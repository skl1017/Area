//! The only place where queries are written: one repository per table, built on
//! the SeaORM entities. Services and routes call these and never query directly.

use chrono::{TimeDelta, Utc};
use sea_orm::{
    ActiveValue::Set,
    ColumnTrait, ConnectionTrait, DatabaseConnection, DatabaseTransaction, DbErr, EntityTrait,
    QueryFilter, QuerySelect, TransactionTrait,
    prelude::DateTimeWithTimeZone,
    sea_query::{Expr, OnConflict},
};
use uuid::Uuid;

use super::entities::{oauth_connection as connection, oauth_state as state};
use crate::oauth2::crypto::EncryptedData;

/// Tokens are refreshed when they expire within this margin.
const REFRESH_MARGIN: TimeDelta = TimeDelta::seconds(30);

pub struct NewOAuthState<'a> {
    pub state_hash: &'a [u8],
    pub user_id: Uuid,
    pub service_id: &'a str,
    pub client_redirect_uri: &'a str,
    pub verifier: Option<&'a EncryptedData>,
    pub browser_nonce_hash: Option<&'a [u8]>,
    pub ttl_secs: i64,
}

pub struct TakenOAuthState {
    pub user_id: Uuid,
    pub service_id: String,
    pub client_redirect_uri: String,
    pub browser_nonce_hash: Option<Vec<u8>>,
    pub verifier: Option<EncryptedData>,
}

#[derive(Clone)]
pub struct OAuthStateRepo {
    db: DatabaseConnection,
}

impl OAuthStateRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }

    pub async fn delete_expired(&self) -> Result<(), DbErr> {
        state::Entity::delete_many()
            .filter(
                state::Column::ExpiresAt
                    .into_expr()
                    .lte(Expr::current_timestamp()),
            )
            .exec(&self.db)
            .await?;
        Ok(())
    }

    pub async fn create(&self, state: NewOAuthState<'_>) -> Result<(), DbErr> {
        let verifier = state.verifier;
        let expires_at = (Utc::now() + TimeDelta::seconds(state.ttl_secs)).fixed_offset();
        state::Entity::insert(state::ActiveModel {
            state_hash: Set(state.state_hash.to_vec()),
            user_id: Set(state.user_id),
            service_id: Set(state.service_id.to_owned()),
            client_redirect_uri: Set(state.client_redirect_uri.to_owned()),
            verifier_ciphertext: Set(verifier.map(|value| value.ciphertext.clone())),
            verifier_nonce: Set(verifier.map(|value| value.nonce.clone())),
            verifier_wrapped_key: Set(verifier.map(|value| value.wrapped_key.clone())),
            verifier_key_nonce: Set(verifier.map(|value| value.key_nonce.clone())),
            browser_nonce_hash: Set(state.browser_nonce_hash.map(<[u8]>::to_vec)),
            expires_at: Set(expires_at),
            ..Default::default()
        })
        .exec_without_returning(&self.db)
        .await?;
        Ok(())
    }

    /// Reads the redirect URI of a pending state without consuming it.
    pub async fn find_redirect_uri(
        &self,
        service_id: &str,
        state_hash: &[u8],
    ) -> Result<Option<String>, DbErr> {
        Ok(state::Entity::find()
            .filter(state::Column::StateHash.eq(state_hash.to_vec()))
            .filter(state::Column::ServiceId.eq(service_id))
            .filter(
                state::Column::ExpiresAt
                    .into_expr()
                    .gt(Expr::current_timestamp()),
            )
            .one(&self.db)
            .await?
            .map(|state| state.client_redirect_uri))
    }

    /// Deletes a pending state of the given service and returns its redirect URI.
    pub async fn take_redirect_uri(
        &self,
        service_id: &str,
        state_hash: &[u8],
    ) -> Result<Option<String>, DbErr> {
        Ok(state::Entity::delete_many()
            .filter(state::Column::StateHash.eq(state_hash.to_vec()))
            .filter(state::Column::ServiceId.eq(service_id))
            .filter(
                state::Column::ExpiresAt
                    .into_expr()
                    .gt(Expr::current_timestamp()),
            )
            .exec_with_returning(&self.db)
            .await?
            .into_iter()
            .next()
            .map(|state| state.client_redirect_uri))
    }

    /// Deletes a pending state (single use) and returns everything it held.
    pub async fn take(&self, state_hash: &[u8]) -> Result<Option<TakenOAuthState>, DbErr> {
        let taken = state::Entity::delete_many()
            .filter(state::Column::StateHash.eq(state_hash.to_vec()))
            .filter(
                state::Column::ExpiresAt
                    .into_expr()
                    .gt(Expr::current_timestamp()),
            )
            .exec_with_returning(&self.db)
            .await?
            .into_iter()
            .next();
        let Some(state) = taken else {
            return Ok(None);
        };
        // The table constraint makes the four verifier columns all set or all null.
        let verifier = match (
            state.verifier_ciphertext,
            state.verifier_nonce,
            state.verifier_wrapped_key,
            state.verifier_key_nonce,
        ) {
            (Some(ciphertext), Some(nonce), Some(wrapped_key), Some(key_nonce)) => {
                Some(EncryptedData {
                    ciphertext,
                    nonce,
                    wrapped_key,
                    key_nonce,
                })
            }
            _ => None,
        };
        Ok(Some(TakenOAuthState {
            user_id: state.user_id,
            service_id: state.service_id,
            client_redirect_uri: state.client_redirect_uri,
            browser_nonce_hash: state.browser_nonce_hash,
            verifier,
        }))
    }
}

/// A connection row read under a lock, with its tokens still encrypted.
pub struct ConnectionTokens {
    pub service_id: String,
    pub status: String,
    pub scopes: Vec<String>,
    pub needs_refresh: bool,
    pub tokens: EncryptedData,
}

#[derive(Clone)]
pub struct ConnectionRepo {
    db: DatabaseConnection,
}

fn expiry(expires_in: Option<i64>) -> Option<DateTimeWithTimeZone> {
    expires_in.map(|seconds| (Utc::now() + TimeDelta::seconds(seconds)).fixed_offset())
}

impl ConnectionRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }

    pub async fn begin(&self) -> Result<DatabaseTransaction, DbErr> {
        self.db.begin().await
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
    ) -> Result<Uuid, DbErr> {
        let saved = connection::Entity::insert(connection::ActiveModel {
            id: Set(Uuid::new_v4()),
            user_id: Set(user_id),
            service_id: Set(service_id.to_owned()),
            encrypted_tokens: Set(tokens.ciphertext.clone()),
            token_nonce: Set(tokens.nonce.clone()),
            wrapped_data_key: Set(tokens.wrapped_key.clone()),
            data_key_nonce: Set(tokens.key_nonce.clone()),
            scopes: Set(scopes.to_vec()),
            expires_at: Set(expiry(expires_in)),
            ..Default::default()
        })
        .on_conflict(
            OnConflict::columns([connection::Column::UserId, connection::Column::ServiceId])
                .update_columns([
                    connection::Column::EncryptedTokens,
                    connection::Column::TokenNonce,
                    connection::Column::WrappedDataKey,
                    connection::Column::DataKeyNonce,
                    connection::Column::Scopes,
                    connection::Column::ExpiresAt,
                ])
                .value(connection::Column::Status, "active")
                .value(connection::Column::UpdatedAt, Expr::current_timestamp())
                .to_owned(),
        )
        .exec_with_returning(&self.db)
        .await?;
        Ok(saved.id)
    }

    pub async fn find_service_id(
        &self,
        connection_id: Uuid,
        user_id: Uuid,
    ) -> Result<Option<String>, DbErr> {
        Ok(connection::Entity::find()
            .filter(connection::Column::Id.eq(connection_id))
            .filter(connection::Column::UserId.eq(user_id))
            .one(&self.db)
            .await?
            .map(|connection| connection.service_id))
    }

    /// Reads a connection and locks its row until the transaction ends.
    pub async fn lock_tokens(
        &self,
        txn: &DatabaseTransaction,
        connection_id: Uuid,
        user_id: Uuid,
    ) -> Result<Option<ConnectionTokens>, DbErr> {
        let Some(connection) = connection::Entity::find()
            .filter(connection::Column::Id.eq(connection_id))
            .filter(connection::Column::UserId.eq(user_id))
            .lock_exclusive()
            .one(txn)
            .await?
        else {
            return Ok(None);
        };
        let needs_refresh = connection
            .expires_at
            .is_some_and(|expires_at| expires_at <= Utc::now() + REFRESH_MARGIN);
        Ok(Some(ConnectionTokens {
            service_id: connection.service_id,
            status: connection.status,
            scopes: connection.scopes,
            needs_refresh,
            tokens: EncryptedData {
                ciphertext: connection.encrypted_tokens,
                nonce: connection.token_nonce,
                wrapped_key: connection.wrapped_data_key,
                key_nonce: connection.data_key_nonce,
            },
        }))
    }

    pub async fn update_tokens(
        &self,
        txn: &impl ConnectionTrait,
        connection_id: Uuid,
        user_id: Uuid,
        tokens: &EncryptedData,
        scopes: &[String],
        expires_in: Option<i64>,
    ) -> Result<(), DbErr> {
        connection::Entity::update_many()
            .set(connection::ActiveModel {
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
            .filter(connection::Column::Id.eq(connection_id))
            .filter(connection::Column::UserId.eq(user_id))
            .exec(txn)
            .await?;
        Ok(())
    }

    pub async fn pause_auth(
        &self,
        txn: &impl ConnectionTrait,
        connection_id: Uuid,
        user_id: Uuid,
    ) -> Result<(), DbErr> {
        connection::Entity::update_many()
            .set(connection::ActiveModel {
                status: Set("paused_auth".to_owned()),
                updated_at: Set(Utc::now().fixed_offset()),
                ..Default::default()
            })
            .filter(connection::Column::Id.eq(connection_id))
            .filter(connection::Column::UserId.eq(user_id))
            .exec(txn)
            .await?;
        Ok(())
    }
}
