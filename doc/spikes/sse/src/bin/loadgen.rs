//! Générateur de charge : crée des runs, les suit en SSE, vérifie l'intégrité
//! des flux et mesure latences / débit.
//!
//! Vérifie pour chaque client SSE : `started`, `progress` x steps (dans l'ordre),
//! `succeeded`, ids strictement croissants, aucun doublon. Un `requeued`
//! (worker mort, bail expiré) remet la séquence attendue à zéro.
//!
//! La dernière ligne de sortie est `RESULT {json}` (parsée par `scripts/bench.sh`).

use std::time::{Duration, Instant};

use clap::Parser;
use futures::StreamExt;
use serde_json::{Value, json};

#[derive(Parser, Debug, Clone)]
struct Args {
    #[arg(long, env = "API_URL", default_value = "http://localhost:8080")]
    api: String,
    /// Nombre de runs créés (en rafale).
    #[arg(long, default_value_t = 200)]
    runs: usize,
    #[arg(long, default_value_t = 5)]
    steps: i32,
    #[arg(long, default_value_t = 200)]
    step_ms: i32,
    /// Clients SSE par run (fan-out : plusieurs onglets / appareils sur le même run).
    #[arg(long, default_value_t = 1)]
    watchers: usize,
    /// Délai avant de se connecter au flux (teste le replay d'un run déjà avancé).
    #[arg(long, default_value_t = 0)]
    connect_delay_ms: u64,
    #[arg(long, default_value_t = 120)]
    timeout_s: u64,
}

struct Outcome {
    first_event_ms: f64,
    done_ms: f64,
    ok: bool,
    error: Option<String>,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args = Args::parse();
    let client = reqwest::Client::builder().pool_max_idle_per_host(1024).build()?;

    println!(
        "loadgen: {} runs x {} steps x {} ms, {} watcher(s)/run -> {} SSE clients",
        args.runs, args.steps, args.step_ms, args.watchers, args.runs * args.watchers
    );

    let t0 = Instant::now();
    let mut tasks = Vec::with_capacity(args.runs);
    for _ in 0..args.runs {
        let (client, args) = (client.clone(), args.clone());
        tasks.push(tokio::spawn(async move { one_run(&client, &args).await }));
    }

    let mut outcomes = Vec::new();
    for t in tasks {
        match t.await? {
            Ok(v) => outcomes.extend(v),
            Err(e) => outcomes.push(Outcome { first_event_ms: 0.0, done_ms: 0.0, ok: false, error: Some(e.to_string()) }),
        }
    }
    let wall = t0.elapsed().as_secs_f64();

    let failures: Vec<_> = outcomes.iter().filter(|o| !o.ok).collect();
    for f in failures.iter().take(5) {
        eprintln!("  FAIL: {}", f.error.as_deref().unwrap_or("?"));
    }
    let mut first: Vec<f64> = outcomes.iter().filter(|o| o.ok).map(|o| o.first_event_ms).collect();
    let mut done: Vec<f64> = outcomes.iter().filter(|o| o.ok).map(|o| o.done_ms).collect();

    let stats: Value = client.get(format!("{}/stats", args.api)).send().await?.json().await?;

    let result = json!({
        "runs": args.runs,
        "steps": args.steps,
        "step_ms": args.step_ms,
        "watchers": args.watchers,
        "sse_clients": outcomes.len(),
        "sse_failures": failures.len(),
        "wall_s": round(wall),
        "throughput_runs_s": round(args.runs as f64 / wall),
        "first_event_ms": pct(&mut first),
        "done_ms": pct(&mut done),
        "stats": stats,
    });

    println!("{}", serde_json::to_string_pretty(&result)?);
    println!("RESULT {result}");
    if !failures.is_empty() {
        std::process::exit(1);
    }
    Ok(())
}

async fn one_run(client: &reqwest::Client, args: &Args) -> anyhow::Result<Vec<Outcome>> {
    let t0 = Instant::now();
    let created: Value = client
        .post(format!("{}/runs", args.api))
        .json(&json!({ "steps": args.steps, "step_ms": args.step_ms }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let id = created["id"].as_str().unwrap_or_default().to_string();

    if args.connect_delay_ms > 0 {
        tokio::time::sleep(Duration::from_millis(args.connect_delay_ms)).await;
    }

    let watchers = (0..args.watchers).map(|_| {
        let (client, url, id) = (client.clone(), format!("{}/runs/{id}/events", args.api), id.clone());
        let (steps, timeout) = (args.steps, Duration::from_secs(args.timeout_s));
        async move {
            match tokio::time::timeout(timeout, watch(&client, &url, steps, t0)).await {
                Ok(Ok((first_event_ms, done_ms))) => Outcome { first_event_ms, done_ms, ok: true, error: None },
                Ok(Err(e)) => Outcome { first_event_ms: 0.0, done_ms: 0.0, ok: false, error: Some(format!("{id}: {e}")) },
                Err(_) => Outcome { first_event_ms: 0.0, done_ms: 0.0, ok: false, error: Some(format!("{id}: timeout")) },
            }
        }
    });
    Ok(futures::future::join_all(watchers).await)
}

/// Lit un flux SSE jusqu'à l'événement terminal et valide la séquence.
async fn watch(client: &reqwest::Client, url: &str, steps: i32, t0: Instant) -> anyhow::Result<(f64, f64)> {
    let resp = client.get(url).header("accept", "text/event-stream").send().await?.error_for_status()?;
    let mut body = resp.bytes_stream();
    let mut buf = String::new();

    let mut first_event_ms = None;
    let mut last_id = 0i64;
    let mut expected_step = 1;
    let mut seen_started = false;
    let mut requeued = 0;

    while let Some(chunk) = body.next().await {
        buf.push_str(&String::from_utf8_lossy(&chunk?));
        while let Some(pos) = buf.find("\n\n") {
            let block: String = buf.drain(..pos + 2).collect();
            let (mut id, mut kind, mut data) = (None, String::new(), String::new());
            for line in block.lines() {
                if let Some(v) = line.strip_prefix("id:") {
                    id = v.trim().parse::<i64>().ok();
                } else if let Some(v) = line.strip_prefix("event:") {
                    kind = v.trim().to_string();
                } else if let Some(v) = line.strip_prefix("data:") {
                    data.push_str(v.trim());
                }
            }
            let Some(id) = id else { continue }; // keep-alive / commentaire
            anyhow::ensure!(id > last_id, "event id not increasing ({id} after {last_id})");
            last_id = id;
            first_event_ms.get_or_insert_with(|| ms(t0));

            match kind.as_str() {
                "started" => {
                    anyhow::ensure!(!seen_started, "duplicate started");
                    seen_started = true;
                }
                "progress" => {
                    anyhow::ensure!(seen_started, "progress before started");
                    let step = serde_json::from_str::<Value>(&data)?["step"].as_i64().unwrap_or(-1);
                    anyhow::ensure!(step == expected_step as i64, "step {step}, expected {expected_step}");
                    expected_step += 1;
                }
                // Worker mort, run remis en file : l'exécution reprend de zéro.
                "requeued" => {
                    requeued += 1;
                    seen_started = false;
                    expected_step = 1;
                }
                "succeeded" => {
                    anyhow::ensure!(expected_step == steps + 1, "succeeded after {} steps", expected_step - 1);
                    if requeued > 0 {
                        eprintln!("  run recovered after {requeued} requeue(s): {url}");
                    }
                    return Ok((first_event_ms.unwrap_or_default(), ms(t0)));
                }
                "failed" => anyhow::bail!("run failed: {data}"),
                other => anyhow::bail!("unknown event {other}"),
            }
        }
    }
    anyhow::bail!("stream closed before terminal event")
}

fn ms(t0: Instant) -> f64 {
    t0.elapsed().as_secs_f64() * 1000.0
}

fn round(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn pct(v: &mut [f64]) -> Value {
    if v.is_empty() {
        return json!(null);
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let at = |p: f64| round(v[((v.len() - 1) as f64 * p).round() as usize]);
    json!({ "p50": at(0.5), "p95": at(0.95), "p99": at(0.99), "max": at(1.0) })
}
