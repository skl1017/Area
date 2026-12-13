// Package serviceauth is the Go side of AREA service tokens, issued by
// auth-service with the OAuth2 client_credentials grant.
//
//   - NewClient returns an *http.Client that gets a token for one target
//     service, caches it and renews it before it expires. The Worker uses it to
//     call the /internal/* routes of the other services.
//   - Verifier checks a JWT signed by auth-service (EdDSA, keys from its JWKS):
//     signature, issuer, audience and expiry. Claims.Authorize then checks the
//     calling service and the scope a route requires.
//
// The other services verify the same tokens in their own language: connector
// (src/auth.rs), workflow (app/services/jwt_verifier.rb), run
// (app/middlewares/auth.py).
package serviceauth
