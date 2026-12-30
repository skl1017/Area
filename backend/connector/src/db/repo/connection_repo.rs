use chrono::{TimeDelta, Utc};
use sea_orm::{
    ActiveValue::Set,
    ColumnTrait, ConnectionTrait, DatabaseConnection, DatabaseTransaction, DbErr, EntityTrait,
    QueryFilter, QueryOrder, QuerySelect,
    prelude::DateTimeWithTimeZone,
    sea_query::{Expr, OnConflict},
};
use uuid::Uuid;

use crate::{
    db::entities::oauth_connection::{self as oauth_connection, Column, Entity},
    oauth2::crypto::EncryptedData,
};

/// Tokens are refreshed when they expire within this margin.
const REFRESH_MARGIN: TimeDelta = TimeDelta::seconds(30);

/// A connection row, with its tokens still encrypted.
pub struct ConnectionTokens {
    pub service_id: String,
    pub status: String,
    pub account_label: String,
    pub scopes: Vec<String>,
    pub needs_refresh: bool,
    pub tokens: EncryptedData,
}

/// Borrows a connection: the shared pool, or a transaction when several calls
/// must happen atomically.
pub struct ConnectionRepo<'a, C: ConnectionTrait = DatabaseConnection> {
    db: &'a C,
}

/// The expiry of a token from the provider's `expires_in`. A value too large
/// for a timestamp means the token does not expire in practice: no expiry.
impl From<oauth_connection::Model> for ConnectionTokens {
    fn from(connection: oauth_connection::Model) -> Self {
        let needs_refresh = connection
            .expires_at
            .is_some_and(|expires_at| expires_at <= Utc::now() + REFRESH_MARGIN);
        Self {
            service_id: connection.service_id,
            status: connection.status,
            account_label: connection.account_label,
            scopes: connection.scopes,
            needs_refresh,
            tokens: EncryptedData {
                ciphertext: connection.encrypted_tokens,
                nonce: connection.token_nonce,
                wrapped_key: connection.wrapped_data_key,
                key_nonce: connection.data_key_nonce,
            },
        }
    }
}

fn expiry(expires_in: Option<i64>) -> Option<DateTimeWithTimeZone> {
    let lifetime = TimeDelta::try_seconds(expires_in?)?;
    Utc::now()
        .checked_add_signed(lifetime)
        .map(|at| at.fixed_offset())
}

impl<'a, C: ConnectionTrait> ConnectionRepo<'a, C> {
    pub fn new(db: &'a C) -> Self {
        Self { db }
    }

    /// Creates the connection of a (user, service) pair, or replaces its tokens
    /// and reactivates it. The connection id is kept on reconnection.
    pub async fn upsert(
        &self,
        user_id: Uuid,
        service_id: &str,
        tokens: &EncryptedData,
        scopes: &[String],
        expires_in: Option<i64>,
        account_label: &str,
    ) -> Result<Uuid, DbErr> {
        let saved = Entity::insert(oauth_connection::ActiveModel {
            id: Set(Uuid::new_v4()),
            user_id: Set(user_id),
            service_id: Set(service_id.to_owned()),
            encrypted_tokens: Set(tokens.ciphertext.clone()),
            token_nonce: Set(tokens.nonce.clone()),
            wrapped_data_key: Set(tokens.wrapped_key.clone()),
            data_key_nonce: Set(tokens.key_nonce.clone()),
            scopes: Set(scopes.to_vec()),
            account_label: Set(account_label.to_owned()),
            expires_at: Set(expiry(expires_in)),
            ..Default::default()
        })
        .on_conflict(
            OnConflict::columns([Column::UserId, Column::ServiceId])
                .update_columns([
                    Column::EncryptedTokens,
                    Column::TokenNonce,
                    Column::WrappedDataKey,
                    Column::DataKeyNonce,
                    Column::Scopes,
                    Column::ExpiresAt,
                    Column::AccountLabel,
                ])
                .value(Column::Status, "active")
                .value(Column::UpdatedAt, Expr::current_timestamp())
                .to_owned(),
        )
        .exec_with_returning(self.db)
        .await?;
        Ok(saved.id)
    }

    /// Lists a user's connections, most recently updated first.
    pub async fn list_for_user(
        &self,
        user_id: Uuid,
    ) -> Result<Vec<oauth_connection::Model>, DbErr> {
        Entity::find()
            .filter(Column::UserId.eq(user_id))
            .order_by_desc(Column::UpdatedAt)
            .all(self.db)
            .await
    }

    pub async fn find_service_id(
        &self,
        connection_id: Uuid,
        user_id: Uuid,
    ) -> Result<Option<String>, DbErr> {
        Ok(Entity::find()
            .filter(Column::Id.eq(connection_id))
            .filter(Column::UserId.eq(user_id))
            .one(self.db)
            .await?
            .map(|connection| connection.service_id))
    }

    /// Reads a connection without locking it.
    pub async fn find_tokens(
        &self,
        connection_id: Uuid,
        user_id: Uuid,
    ) -> Result<Option<ConnectionTokens>, DbErr> {
        Ok(Entity::find()
            .filter(Column::Id.eq(connection_id))
            .filter(Column::UserId.eq(user_id))
            .one(self.db)
            .await?
            .map(ConnectionTokens::from))
    }

    pub async fn update_tokens(
        &self,
        connection_id: Uuid,
        user_id: Uuid,
        tokens: &EncryptedData,
        scopes: &[String],
        expires_in: Option<i64>,
    ) -> Result<(), DbErr> {
        Entity::update_many()
            .set(oauth_connection::ActiveModel {
                encrypted_tokens: Set(tokens.ciphertext.clone()),
                token_nonce: Set(tokens.nonce.clone()),
                wrapped_data_key: Set(tokens.wrapped_key.clone()),
                data_key_nonce: Set(tokens.key_nonce.clone()),
                scopes: Set(scopes.to_vec()),
                expires_at: Set(expiry(expires_in)),
                status: Set("active".to_owned()),
                updated_at: Set(Utc::now().fixed_offset()),
                ..Default::default()
            })
            .filter(Column::Id.eq(connection_id))
            .filter(Column::UserId.eq(user_id))
            .exec(self.db)
            .await?;
        Ok(())
    }

    pub async fn pause_auth(&self, connection_id: Uuid, user_id: Uuid) -> Result<(), DbErr> {
        Entity::update_many()
            .set(oauth_connection::ActiveModel {
                status: Set("paused_auth".to_owned()),
                updated_at: Set(Utc::now().fixed_offset()),
                ..Default::default()
            })
            .filter(Column::Id.eq(connection_id))
            .filter(Column::UserId.eq(user_id))
            .exec(self.db)
            .await?;
        Ok(())
    }
}

/// Row locks only make sense inside a transaction, so these methods are only
/// available on a repository built from one.
impl ConnectionRepo<'_, DatabaseTransaction> {
    /// Reads the connection a user already has for a service, if any, and locks
    /// its row until the transaction ends.
    pub async fn lock_for_service(
        &self,
        user_id: Uuid,
        service_id: &str,
    ) -> Result<Option<ConnectionTokens>, DbErr> {
        Ok(Entity::find()
            .filter(Column::UserId.eq(user_id))
            .filter(Column::ServiceId.eq(service_id))
            .lock_exclusive()
            .one(self.db)
            .await?
            .map(ConnectionTokens::from))
    }

    /// Reads a connection and locks its row until the transaction ends.
    pub async fn lock_tokens(
        &self,
        connection_id: Uuid,
        user_id: Uuid,
    ) -> Result<Option<ConnectionTokens>, DbErr> {
        Ok(Entity::find()
            .filter(Column::Id.eq(connection_id))
            .filter(Column::UserId.eq(user_id))
            .lock_exclusive()
            .one(self.db)
            .await?
            .map(ConnectionTokens::from))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expiry_is_none_without_expires_in() {
        assert_eq!(expiry(None), None);
    }

    #[test]
    fn expiry_adds_expires_in_to_now() {
        let at = expiry(Some(3600)).expect("an expiry");
        let lifetime = at.with_timezone(&Utc) - Utc::now();
        assert!((3590..=3600).contains(&lifetime.num_seconds()));
    }

    #[test]
    fn expiry_ignores_out_of_range_expires_in() {
        assert_eq!(expiry(Some(i64::MAX)), None);
        assert_eq!(expiry(Some(i64::MIN)), None);
        assert_eq!(expiry(Some(i64::MAX / 1000)), None);
    }
}
