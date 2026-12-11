use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use tokio::sync::OwnedMutexGuard;
use uuid::Uuid;

/// One async lock per connection, so concurrent refreshes of the same
/// connection wait here instead of each holding a pooled database connection
/// while they wait for the row lock.
#[derive(Default)]
pub(super) struct RefreshLocks {
    locks: Mutex<HashMap<Uuid, Arc<tokio::sync::Mutex<()>>>>,
}

impl RefreshLocks {
    pub(super) async fn lock(&self, connection_id: Uuid) -> OwnedMutexGuard<()> {
        let lock = {
            let mut locks = self
                .locks
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            // Drop the locks nobody holds or waits for, so the map stays small.
            locks.retain(|_, lock| Arc::strong_count(lock) > 1);
            Arc::clone(locks.entry(connection_id).or_default())
        };
        lock.lock_owned().await
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[tokio::test]
    async fn same_connection_waits() {
        let locks = RefreshLocks::default();
        let id = Uuid::new_v4();
        let _held = locks.lock(id).await;
        let second = tokio::time::timeout(Duration::from_millis(50), locks.lock(id)).await;
        assert!(second.is_err());
    }

    #[tokio::test]
    async fn other_connections_do_not_wait() {
        let locks = RefreshLocks::default();
        let _held = locks.lock(Uuid::new_v4()).await;
        let other =
            tokio::time::timeout(Duration::from_millis(50), locks.lock(Uuid::new_v4())).await;
        assert!(other.is_ok());
    }

    #[tokio::test]
    async fn released_locks_are_dropped() {
        let locks = RefreshLocks::default();
        drop(locks.lock(Uuid::new_v4()).await);
        drop(locks.lock(Uuid::new_v4()).await);
        assert_eq!(locks.locks.lock().unwrap().len(), 1);
    }
}
