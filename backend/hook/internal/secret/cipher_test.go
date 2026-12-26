package secret

import (
	"bytes"
	"testing"

	"github.com/google/uuid"
)

func TestCipher_roundTrip(t *testing.T) {
	key := bytes.Repeat([]byte{0x11}, 32)
	c, err := NewCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	id := uuid.MustParse("6ba7b810-9dad-11d1-80b4-00c04fd430c8")
	plain := []byte("super-secret-webhook-key")

	enc := c.Encrypt(plain, id)
	got, err := c.Decrypt(enc, id)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, plain) {
		t.Fatalf("got %q, want %q", got, plain)
	}
}

func TestCipher_wrongKey(t *testing.T) {
	c1, err := NewCipher(bytes.Repeat([]byte{1}, 32))
	if err != nil {
		t.Fatal(err)
	}
	c2, err := NewCipher(bytes.Repeat([]byte{2}, 32))
	if err != nil {
		t.Fatal(err)
	}
	id := uuid.New()
	enc := c1.Encrypt([]byte("secret"), id)
	if _, err := c2.Decrypt(enc, id); err == nil {
		t.Fatal("decrypt with wrong key succeeded")
	}
}

func TestCipher_wrongWebhookID(t *testing.T) {
	c, err := NewCipher(bytes.Repeat([]byte{3}, 32))
	if err != nil {
		t.Fatal(err)
	}
	id := uuid.MustParse("6ba7b810-9dad-11d1-80b4-00c04fd430c8")
	other := uuid.MustParse("6ba7b811-9dad-11d1-80b4-00c04fd430c8")
	enc := c.Encrypt([]byte("secret"), id)
	if _, err := c.Decrypt(enc, other); err == nil {
		t.Fatal("decrypt with wrong webhook id succeeded")
	}
}

func TestParseKey(t *testing.T) {
	valid := bytes.Repeat([]byte{7}, 32)
	encoded := "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc="
	got, err := ParseKey(encoded)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, valid) {
		t.Fatalf("key bytes mismatch")
	}

	for _, tc := range []struct {
		name, value string
	}{
		{"empty", ""},
		{"not base64", "%%%"},
		{"wrong length", "AQID"}, // 3 bytes
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := ParseKey(tc.value); err == nil {
				t.Fatal("expected error")
			}
		})
	}
}
