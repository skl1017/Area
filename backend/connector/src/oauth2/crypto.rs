use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead, aead::Payload};
use base64::{Engine, engine::general_purpose::STANDARD};
use rand::{RngCore, rngs::OsRng};

use super::{config::required_env, error::OAuth2Error};

const ENVELOPE_AAD: &[u8] = b"area-connector-envelope-v1";

pub(crate) struct EncryptedData {
    pub ciphertext: Vec<u8>,
    pub nonce: Vec<u8>,
    pub wrapped_key: Vec<u8>,
    pub key_nonce: Vec<u8>,
}

#[derive(Clone)]
pub(crate) struct TokenCipher {
    encryption_key: [u8; 32],
}

impl TokenCipher {
    pub(crate) fn from_env() -> Result<Self, OAuth2Error> {
        let encoded_key = required_env("CONNECTOR_ENCRYPTION_KEY")?;
        let decoded_key = STANDARD
            .decode(encoded_key)
            .map_err(|_| OAuth2Error::InvalidConfiguration("CONNECTOR_ENCRYPTION_KEY".into()))?;
        let encryption_key: [u8; 32] = decoded_key
            .try_into()
            .map_err(|_| OAuth2Error::InvalidConfiguration("CONNECTOR_ENCRYPTION_KEY".into()))?;
        Ok(Self { encryption_key })
    }

    #[cfg(any(test, feature = "test-support"))]
    pub(crate) fn new(encryption_key: [u8; 32]) -> Self {
        Self { encryption_key }
    }

    pub(crate) fn seal(&self, plaintext: &[u8], aad: &[u8]) -> Result<EncryptedData, OAuth2Error> {
        let mut data_key = [0_u8; 32];
        let mut nonce = [0_u8; 12];
        let mut key_nonce = [0_u8; 12];
        OsRng.fill_bytes(&mut data_key);
        OsRng.fill_bytes(&mut nonce);
        OsRng.fill_bytes(&mut key_nonce);
        let data_cipher =
            Aes256Gcm::new_from_slice(&data_key).map_err(|_| OAuth2Error::Encryption)?;
        let key_cipher =
            Aes256Gcm::new_from_slice(&self.encryption_key).map_err(|_| OAuth2Error::Encryption)?;
        let ciphertext = data_cipher
            .encrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: plaintext,
                    aad,
                },
            )
            .map_err(|_| OAuth2Error::Encryption)?;
        let wrapped_key = key_cipher
            .encrypt(
                Nonce::from_slice(&key_nonce),
                Payload {
                    msg: &data_key,
                    aad: ENVELOPE_AAD,
                },
            )
            .map_err(|_| OAuth2Error::Encryption)?;
        Ok(EncryptedData {
            ciphertext,
            nonce: nonce.to_vec(),
            wrapped_key,
            key_nonce: key_nonce.to_vec(),
        })
    }

    pub(crate) fn unseal(
        &self,
        encrypted: &EncryptedData,
        aad: &[u8],
    ) -> Result<Vec<u8>, OAuth2Error> {
        let key_nonce: [u8; 12] = encrypted
            .key_nonce
            .as_slice()
            .try_into()
            .map_err(|_| OAuth2Error::InvalidStoredData)?;
        let nonce: [u8; 12] = encrypted
            .nonce
            .as_slice()
            .try_into()
            .map_err(|_| OAuth2Error::InvalidStoredData)?;
        let key_cipher =
            Aes256Gcm::new_from_slice(&self.encryption_key).map_err(|_| OAuth2Error::Encryption)?;
        let data_key = key_cipher
            .decrypt(
                Nonce::from_slice(&key_nonce),
                Payload {
                    msg: &encrypted.wrapped_key,
                    aad: ENVELOPE_AAD,
                },
            )
            .map_err(|_| OAuth2Error::Encryption)?;
        let data_key: [u8; 32] = data_key
            .as_slice()
            .try_into()
            .map_err(|_| OAuth2Error::InvalidStoredData)?;
        let data_cipher =
            Aes256Gcm::new_from_slice(&data_key).map_err(|_| OAuth2Error::Encryption)?;
        data_cipher
            .decrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: &encrypted.ciphertext,
                    aad,
                },
            )
            .map_err(|_| OAuth2Error::Encryption)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelope_encryption_round_trips_and_authenticates_context() {
        let cipher = TokenCipher::new([7_u8; 32]);
        let encrypted = cipher.seal(b"token payload", b"user:github").unwrap();
        assert_eq!(
            cipher.unseal(&encrypted, b"user:github").unwrap(),
            b"token payload"
        );
        assert!(cipher.unseal(&encrypted, b"other-user:github").is_err());
    }
}
