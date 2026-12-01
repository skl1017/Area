package main

import (
	"context"
	"net/http"
	"net/url"
	"testing"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

const provider = "http://mock:8080/default"

func authorize(t *testing.T, conf *oauth2.Config, state, verifier string) string {
	noFollow := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := noFollow.Get(conf.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier)))
	if err != nil {
		t.Fatal(err)
	}
	loc, _ := url.Parse(res.Header.Get("Location"))
	if loc.Query().Get("state") != state {
		t.Fatalf("state mismatch: %v", loc)
	}
	return loc.Query().Get("code")
}

// Code flow + PKCE (S256) against a local OIDC provider, then ID token check.
func TestCodeFlowWithPKCE(t *testing.T) {
	ctx := context.Background()
	p, err := oidc.NewProvider(ctx, provider)
	if err != nil {
		t.Fatal(err)
	}
	conf := &oauth2.Config{ClientID: "area-web", ClientSecret: "unused", Endpoint: p.Endpoint(),
		RedirectURL: "http://localhost:8081/auth/callback", Scopes: []string{oidc.ScopeOpenID, "email"}}

	verifier := oauth2.GenerateVerifier()
	code := authorize(t, conf, "state-123", verifier)
	tok, err := conf.Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := tok.Extra("id_token").(string)
	idt, err := p.Verifier(&oidc.Config{ClientID: "area-web"}).Verify(ctx, raw)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("ID token verified: iss=%s sub=%s", idt.Issuer, idt.Subject)

	// An intercepted code is useless without the verifier.
	code2 := authorize(t, conf, "state-456", oauth2.GenerateVerifier())
	if _, err := conf.Exchange(ctx, code2, oauth2.VerifierOption(oauth2.GenerateVerifier())); err == nil {
		t.Error("exchange with a wrong verifier was accepted")
	} else {
		t.Logf("wrong verifier refused: %v", err)
	}

	// Replaying a code that was already used.
	if _, err := conf.Exchange(ctx, code, oauth2.VerifierOption(verifier)); err == nil {
		t.Log("NOTE: the mock accepts a replayed code (a real provider must not)")
	} else {
		t.Logf("replayed code refused: %v", err)
	}
}
