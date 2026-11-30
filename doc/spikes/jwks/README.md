# Spike JWKS (gin + go-jose + go-jwks)

- `issuer/` (:8080) — génère une clé RSA au boot, `POST /sign` signe le JSON reçu en JWT RS256, `GET /.well-known/jwks.json` expose la clé publique.
- `verifier/` (:8081) — `GET /verify` avec `Authorization: Bearer <jwt>` ; récupère la clé par `kid` via `github.com/s12v/go-jwks` (cache + refresh), vérifie signature, `iss` et `exp`. URL du JWKS configurable via `JWKS_URL`.

```sh
go run ./issuer &
go run ./verifier &
T=$(curl -s -XPOST localhost:8080/sign -d '{"user":"loan"}' | jq -r .token)
curl localhost:8081/verify -H "Authorization: Bearer $T"
```

## Docker

```sh
docker compose up --build
```

Un seul `Dockerfile` (multi-stage, image finale distroless) ; le service à compiler est choisi via l'arg `SERVICE`. Dans compose, le verifier va chercher le JWKS sur `http://issuer:8080/.well-known/jwks.json`.
