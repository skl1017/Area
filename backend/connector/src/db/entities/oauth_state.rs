use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "oauth_states")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub state_hash: Vec<u8>,
    pub user_id: Uuid,
    pub service_id: String,
    pub client_redirect_uri: String,
    pub verifier_ciphertext: Option<Vec<u8>>,
    pub verifier_nonce: Option<Vec<u8>>,
    pub verifier_wrapped_key: Option<Vec<u8>>,
    pub verifier_key_nonce: Option<Vec<u8>>,
    pub browser_nonce_hash: Option<Vec<u8>>,
    pub expires_at: DateTimeWithTimeZone,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
