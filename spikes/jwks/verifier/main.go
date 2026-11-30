// Verifier: fetches the issuer's JWKS through go-jwks (cached + refreshed)
// and verifies JWTs received as "Authorization: Bearer <token>".
package main

import (
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	jwks "github.com/s12v/go-jwks"
	"gopkg.in/square/go-jose.v2/jwt"
)

func main() {
	jwksURL := os.Getenv("JWKS_URL")
	if jwksURL == "" {
		jwksURL = "http://localhost:8080/.well-known/jwks.json"
	}

	// refresh every 5 min, keep keys for up to 1h if the issuer is down
	client := jwks.NewDefaultClient(jwks.NewWebSource(jwksURL, &http.Client{Timeout: 5 * time.Second}), 5*time.Minute, time.Hour)

	r := gin.Default()

	r.GET("/verify", func(c *gin.Context) {
		raw := strings.TrimPrefix(c.GetHeader("Authorization"), "Bearer ")
		tok, err := jwt.ParseSigned(raw)
		if err != nil || len(tok.Headers) == 0 {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "malformed token"})
			return
		}

		key, err := client.GetSignatureKey(c.Request.Context(), tok.Headers[0].KeyID)
		if err != nil {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "unknown kid: " + err.Error()})
			return
		}

		var std jwt.Claims
		var custom map[string]any
		if err := tok.Claims(key.Key, &std, &custom); err != nil {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "bad signature: " + err.Error()})
			return
		}
		if err := std.Validate(jwt.Expected{Issuer: "http://localhost:8080", Time: time.Now()}); err != nil {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid claims: " + err.Error()})
			return
		}

		c.JSON(http.StatusOK, gin.H{"valid": true, "kid": key.KeyID, "data": custom["data"]})
	})

	log.Fatal(r.Run(":8081"))
}
