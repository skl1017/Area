// Package secret encrypts webhook HMAC secrets at rest (AES-256-GCM).
package secret

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"errors"
	"fmt"

	"github.com/google/uuid"
)

// Cipher seals and opens webhook secrets with HOOK_ENCRYPTION_KEY.
type Cipher struct {
	aead cipher.AEAD
}

// ParseKey decodes a base64-encoded 32-byte AES-256 key.
func ParseKey(encoded string) ([]byte, error) {
	if encoded == "" {
		return nil, errors.New("encryption key is empty")
	}
	key, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, fmt.Errorf("encryption key is not valid base64: %w", err)
	}
	if len(key) != 32 {
		return nil, fmt.Errorf("encryption key must decode to 32 bytes, got %d", len(key))
	}
	return key, nil
}

// NewCipher builds a cipher from a 32-byte key.
func NewCipher(key []byte) (*Cipher, error) {
	if len(key) != 32 {
		return nil, fmt.Errorf("encryption key must be 32 bytes, got %d", len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("aes cipher: %w", err)
	}
	aead, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil, fmt.Errorf("gcm: %w", err)
	}
	return &Cipher{aead: aead}, nil
}

// Encrypt seals plaintext with webhookID as additional authenticated data.
// The returned blob contains the random nonce, ciphertext, and tag.
func (c *Cipher) Encrypt(plaintext []byte, webhookID uuid.UUID) []byte {
	return c.aead.Seal(nil, nil, plaintext, aad(webhookID))
}

// Decrypt opens secretEnc; webhookID must match the value passed to Encrypt.
func (c *Cipher) Decrypt(secretEnc []byte, webhookID uuid.UUID) ([]byte, error) {
	out, err := c.aead.Open(nil, nil, secretEnc, aad(webhookID))
	if err != nil {
		return nil, fmt.Errorf("decrypt webhook secret: %w", err)
	}
	return out, nil
}

func aad(webhookID uuid.UUID) []byte {
	return []byte(webhookID.String())
}