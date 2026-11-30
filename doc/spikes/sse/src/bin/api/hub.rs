//! Fan-out des événements : UNE connexion `LISTEN run_events` par instance
//! d'API, puis un `broadcast` tokio par run suivi. Le nombre de clients SSE ne
//! consomme donc pas de connexions Postgres (sauf la requête de replay, brève).

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use sqlx::postgres::PgListener;
use sse_spike::RunEvent;
use tokio::sync::broadcast;
use tracing::warn;
use uuid::Uuid;

#[derive(Clone)]
pub enum Msg {
    Event(Arc<RunEvent>),
    /// Le listener s'est reconnecté : des notifications ont pu être perdues,
    /// les abonnés doivent relire la DB depuis leur dernier id.
    Resync,
}

#[derive(Default)]
pub struct Hub {
    subs: Mutex<HashMap<Uuid, broadcast::Sender<Msg>>>,
}

impl Hub {
    pub fn subscribe(&self, run_id: Uuid) -> broadcast::Receiver<Msg> {
        self.subs
            .lock()
            .unwrap()
            .entry(run_id)
            .or_insert_with(|| broadcast::channel(64).0)
            .subscribe()
    }

    /// À appeler après avoir droppé son `Receiver`.
    pub fn release(&self, run_id: Uuid) {
        let mut subs = self.subs.lock().unwrap();
        if subs.get(&run_id).is_some_and(|tx| tx.receiver_count() == 0) {
            subs.remove(&run_id);
        }
    }

    pub fn len(&self) -> usize {
        self.subs.lock().unwrap().len()
    }

    /// Boucle de réception des `NOTIFY` : à lancer dans une tâche dédiée.
    pub async fn run(&self, mut listener: PgListener) {
        loop {
            match listener.try_recv().await {
                Ok(Some(n)) => match serde_json::from_str::<RunEvent>(n.payload()) {
                    Ok(ev) => self.publish(ev),
                    Err(e) => warn!(error = %e, "bad notification payload"),
                },
                // Connexion perdue puis rétablie par sqlx : on a pu rater des events.
                Ok(None) => {
                    warn!("listener reconnected, asking subscribers to resync");
                    self.resync_all();
                }
                Err(e) => {
                    warn!(error = %e, "listener error");
                    tokio::time::sleep(Duration::from_millis(500)).await;
                }
            }
        }
    }

    fn publish(&self, ev: RunEvent) {
        if let Some(tx) = self.subs.lock().unwrap().get(&ev.run_id) {
            let _ = tx.send(Msg::Event(Arc::new(ev)));
        }
    }

    fn resync_all(&self) {
        for tx in self.subs.lock().unwrap().values() {
            let _ = tx.send(Msg::Resync);
        }
    }
}
