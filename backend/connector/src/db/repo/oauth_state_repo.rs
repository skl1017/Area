use chrono::{TimeDelta, Utc};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, ConnectionTrait, DatabaseConnection, DbErr, EntityTrait,
    QueryFilter, sea_query::Expr,
};
use uuid::Uuid;

use crate::{
    db::entities::oauth_state::{self as oauth_state, Column, Entity},
    oauth2::crypto::EncryptedData,
};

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

/// Borrows a connection: the shared pool, or a transaction.
pub struct OAuthStateRepo<'a, C: ConnectionTrait = DatabaseConnection> {
    db: &'a C,
}

impl<'a, C: ConnectionTrait> OAuthStateRepo<'a, C> {
    pub fn new(db: &'a C) -> Self {
        Self { db }
    }

    pub async fn delete_expired(&self) -> Result<(), DbErr> {
        Entity::delete_many()
            .filter(Column::ExpiresAt.into_expr().lte(Expr::current_timestamp()))
            .exec(self.db)
            .await?;
        Ok(())
    }

    pub async fn create(&self, state: NewOAuthState<'_>) -> Result<(), DbErr> {
        let verifier = state.verifier;
        let expires_at = (Utc::now() + TimeDelta::seconds(state.ttl_secs)).fixed_offset();
        Entity::insert(oauth_state::ActiveModel {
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
        .exec_without_returning(self.db)
        .await?;
        Ok(())
    }

    /// Reads the redirect URI of a pending state without consuming it.
    pub async fn find_redirect_uri(
        &self,
        service_id: &str,
        state_hash: &[u8],
    ) -> Result<Option<String>, DbErr> {
        Ok(Entity::find()
            .filter(Column::StateHash.eq(state_hash.to_vec()))
            .filter(Column::ServiceId.eq(service_id))
            .filter(Column::ExpiresAt.into_expr().gt(Expr::current_timestamp()))
            .one(self.db)
            .await?
            .map(|state| state.client_redirect_uri))
    }

    /// Deletes a pending state of the given service and returns its redirect URI.
    pub async fn take_redirect_uri(
        &self,
        service_id: &str,
        state_hash: &[u8],
    ) -> Result<Option<String>, DbErr> {
        Ok(Entity::delete_many()
            .filter(Column::StateHash.eq(state_hash.to_vec()))
            .filter(Column::ServiceId.eq(service_id))
            .filter(Column::ExpiresAt.into_expr().gt(Expr::current_timestamp()))
            .exec_with_returning(self.db)
            .await?
            .into_iter()
            .next()
            .map(|state| state.client_redirect_uri))
    }

    /// Deletes a pending state (single use) and returns everything it held.
    pub async fn take(&self, state_hash: &[u8]) -> Result<Option<TakenOAuthState>, DbErr> {
        let taken = Entity::delete_many()
            .filter(Column::StateHash.eq(state_hash.to_vec()))
            .filter(Column::ExpiresAt.into_expr().gt(Expr::current_timestamp()))
            .exec_with_returning(self.db)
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
