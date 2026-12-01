# Spike : OIDC + PKCE et JWT EdDSA en Go, comparé à TypeScript (#34)

## Question

`auth-service` en Go tient-il face à TypeScript pour un login OIDC (code flow + PKCE) et des JWT EdDSA publiés en JWKS ? Le spike JWKS existant est en RS256.

## Résultat : oui, EdDSA validé ✅

**Temps passé : ~40 min** (avec Claude).

- **Émetteur Go** (`issuer/`) : clé Ed25519, JWT EdDSA avec `kid`, JWKS. Un jeton fait 262 octets.
- **Vérification** :
  - par la lib du spike JWKS (`s12v/go-jwks`), qui charge la clé Ed25519 sans changement ;
  - par go-jose v4, qui **impose une liste d'algorithmes autorisés** (un jeton EdDSA est refusé si seul RS256 est autorisé) ;
  - par un service **TypeScript** (`jose`), qui vérifie les jetons du service Go et refuse un jeton falsifié.
- **Code flow + PKCE** (`pkce_test.go`) contre un fournisseur OIDC local (`mock-oauth2-server`) : `golang.org/x/oauth2` génère le verifier et le challenge S256, `go-oidc` vérifie l'ID token. Un code intercepté échange avec un mauvais verifier est refusé (`invalid_pkce`).

## Rejouer

```sh
docker network create spike-oidc
docker run -d --rm --name mock --network spike-oidc -e 'JSON_CONFIG={"interactiveLogin":false}' ghcr.io/navikt/mock-oauth2-server:2.1.10
docker run --rm -v "$PWD":/src -w /src -e CGO_ENABLED=0 golang:1.26 go build -o bin/issuer ./issuer
docker run -d --rm --name issuer --network spike-oidc -v "$PWD/bin":/b gcr.io/distroless/static-debian12 /b/issuer
docker run --rm --network spike-oidc -v "$PWD":/src -w /src golang:1.26 go test -v .
```

## Ce qui a été pénible

- **Le fournisseur de test accepte un code déjà utilisé** : la protection contre le rejeu ne peut pas être prouvée avec lui. Il faudra la tester sur notre propre callback (`state` à usage unique).
- **Le fournisseur de test affiche une page de connexion par défaut** : il faut `interactiveLogin: false` pour un test automatique.
- **Un binaire compilé avec CGO ne tourne pas dans une image distroless** : il faut `CGO_ENABLED=0`.

## Conséquence pour le projet

- **EdDSA est confirmé**, RS256 n'est plus nécessaire comme repli. L'interopérabilité avec un service TypeScript est prouvée, donc mélanger les langages reste possible.
- **Rien ne justifie de sortir `auth-service` de Go** : PKCE et OIDC sont fournis par des librairies maintenues par l'équipe Go et CoreOS.
- **`mock-oauth2-server` est utile en CI** : les tests e2e de login tournent sans compte Google.
