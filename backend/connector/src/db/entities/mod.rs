//! ORM entities: one per table, mirroring `migrations/`. Queries on them are
//! written in `repositories/` only.

pub mod oauth_connection;
pub mod oauth_state;
