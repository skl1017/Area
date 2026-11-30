#!/usr/bin/env bash
# Bench du spike : pour chaque N de workers, mesure
#   1. le temps de démarrage de N conteneurs worker (docker up -> tous "ready" en DB)
#   2. la mémoire (idle et pic sous charge) des workers et de l'API
#   3. le débit / les latences SSE et l'intégrité (pas de double traitement)
#
# Usage : scripts/bench.sh [N...]          (défaut : 1 2 4 8)
# Env   : API_PORT=8080 RUNS=200 STEPS=5 STEP_MS=200 WATCHERS=1 WORKER_CONCURRENCY=4
set -euo pipefail
cd "$(dirname "$0")/.."

NS=("${@:-1 2 4 8}"); [[ $# -eq 0 ]] && NS=(1 2 4 8)
RUNS=${RUNS:-200} STEPS=${STEPS:-5} STEP_MS=${STEP_MS:-200} WATCHERS=${WATCHERS:-1}
export WORKER_CONCURRENCY=${WORKER_CONCURRENCY:-4}
export API_PORT=${API_PORT:-8080} API_URL="http://localhost:${API_PORT:-8080}"
OUT="results/bench-$(date +%Y%m%d-%H%M%S).md"

psql() { docker compose exec -T db psql -U spike -d spike -tAq -c "$1"; }
now_ms() { date +%s%3N; }
# Mémoire en Mio d'un ensemble de conteneurs (somme / max) via docker stats.
mem_of() {
  local ids; ids=$(docker compose ps -q "$1")
  [[ -z $ids ]] && { echo "0 0"; return; }
  docker stats --no-stream --format '{{.MemUsage}}' $ids | awk '{
      v=$1; u=v; gsub(/[0-9.]/,"",u); gsub(/[A-Za-z]/,"",v);
      if (u=="GiB") v*=1024; else if (u=="KiB") v/=1024; else if (u=="B") v/=1048576;
      s+=v; if (v>m) m=v } END { printf "%.1f %.1f\n", s, m }'
}

echo "==> build"
cargo build --release --bin loadgen -q
docker compose build -q
docker compose up -d --wait db api
until curl -sf "$API_URL/healthz" >/dev/null; do sleep 0.2; done
api_idle=$(mem_of api | cut -d' ' -f2)
img_size=$(docker image inspect area-sse-spike:latest --format '{{.Size}}' | awk '{printf "%.1f", $1/1048576}')

{
  echo "# Bench SSE + workers — $(date -Iseconds)"
  echo
  echo "Hôte : $(nproc) CPU, $(free -g | awk '/Mem/{print $2}') Gio · image \`area-sse-spike\` : ${img_size} Mio · API idle : ${api_idle} Mio"
  echo
  echo "Charge : ${RUNS} runs × ${STEPS} steps × ${STEP_MS} ms, ${WATCHERS} client(s) SSE/run, WORKER_CONCURRENCY=${WORKER_CONCURRENCY}"
  echo
  echo "| N workers | démarrage N conteneurs (ms) | boot process moy. (ms) | mém. worker idle (Mio) | mém. worker pic (Mio) | mém. API pic (Mio) | débit (runs/s) | débit théorique | 1er event p95 (ms) | fin p50 / p95 (ms) | attente file p95 (ms) | runs rejoués | erreurs SSE |"
  echo "|---|---|---|---|---|---|---|---|---|---|---|---|---|"
} > "$OUT"

for N in "${NS[@]}"; do
  echo "==> N=$N"
  docker compose rm -sf worker >/dev/null 2>&1 || true
  psql "TRUNCATE runs, run_events, workers"

  # 1. Démarrage à froid de N conteneurs (création + start + connexion DB + LISTEN).
  t0=$(now_ms)
  docker compose up -d --no-deps --scale worker="$N" worker >/dev/null 2>&1
  until [[ $(psql "SELECT count(*) FROM workers") -ge $N ]]; do sleep 0.05; done
  startup=$(( $(now_ms) - t0 ))
  boot_avg=$(psql "SELECT round(avg(boot_ms)) FROM workers")
  sleep 2
  w_idle=$(mem_of worker | cut -d' ' -f2)

  # 2. Charge + échantillonnage mémoire en parallèle.
  peak_file=$(mktemp)
  ( while :; do echo "$(mem_of worker | cut -d' ' -f2) $(mem_of api | cut -d' ' -f2)" >> "$peak_file"; done ) &
  sampler=$!
  result=$(./target/release/loadgen --runs "$RUNS" --steps "$STEPS" --step-ms "$STEP_MS" --watchers "$WATCHERS" | sed -n 's/^RESULT //p') || true
  kill $sampler 2>/dev/null; wait $sampler 2>/dev/null || true
  w_peak=$(sort -k1 -n "$peak_file" | tail -1 | cut -d' ' -f1)
  a_peak=$(sort -k2 -n "$peak_file" | tail -1 | cut -d' ' -f2)
  rm -f "$peak_file"

  theo=$(awk -v n="$N" -v c="$WORKER_CONCURRENCY" -v s="$STEPS" -v ms="$STEP_MS" 'BEGIN{printf "%.1f", n*c*1000/(s*ms)}')
  row=$(jq -r --arg n "$N" --arg st "$startup" --arg ba "$boot_avg" --arg wi "$w_idle" --arg wp "$w_peak" --arg ap "$a_peak" --arg th "$theo" '
    "| \($n) | \($st) | \($ba) | \($wi) | \($wp) | \($ap) | \(.throughput_runs_s) | \($th) | \(.first_event_ms.p95) | \(.done_ms.p50) / \(.done_ms.p95) | \(.stats.db.queue_wait_ms.p95 | floor) | \(.stats.db.retried) | \(.sse_failures) |"' <<<"$result")
  echo "$row" | tee -a "$OUT"
  echo "    répartition : $(jq -c '.stats.db.by_worker | [.[]]' <<<"$result")"
done

# 3. Arrêt propre : temps de drain d'un worker en plein run.
echo "==> graceful shutdown"
./target/release/loadgen --runs 20 --steps 10 --step-ms 200 >/dev/null &
sleep 1
t0=$(now_ms); docker compose stop worker >/dev/null 2>&1; stop_ms=$(( $(now_ms) - t0 ))
wait || true
lost=$(psql "SELECT count(*) FROM runs WHERE status = 'running'")
{
  echo
  echo "Arrêt (\`docker compose stop worker\` en pleine charge) : ${stop_ms} ms, runs restés \`running\` : ${lost}"
} | tee -a "$OUT"

echo; echo "==> résultats : $OUT"
