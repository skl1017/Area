# Spike — webhooks dans le builder (références depuis les exemples)

## Objectif

Vérifier bout en bout qu'un webhook `custom` alimente les exemples, que le builder propose des chemins `{{ trigger.body… }}`, et qu'un workflow activé produit un run.

## Résultat

- `samplePaths` et le sélecteur de références listent les champs des corps reçus, groupés par événement.
- Parcours manuel validé avec les commandes ci-dessous (stack `docker compose` locale).

## Temps passé

~1 h (parcours curl + vérif builder).

## Rejouer

Prérequis : `docker compose up -d --build gateway auth connector workflow hook run worker` (et la gateway sur le port 80).

```sh
# Jeton utilisateur (adapter email / mot de passe)
TOKEN=$(curl -sS -X POST http://localhost/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"…"}' | jq -r .accessToken)

# Créer un webhook custom (pas de secret ; l’URL contient le token)
CREATE=$(curl -sS -X POST http://localhost/api/v1/webhooks \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"builder-e2e","source":"custom"}')
WEBHOOK_ID=$(echo "$CREATE" | jq -r .id)
HOOK_URL=$(echo "$CREATE" | jq -r .hookUrl)

# Premier appel (corps JSON)
curl -sS -X POST "$HOOK_URL" \
  -H 'Content-Type: application/json' \
  -d '{"issue":{"title":"From curl"}}'

# Exemples visibles côté API
curl -sS -H "Authorization: Bearer $TOKEN" \
  "http://localhost/api/v1/webhooks/$WEBHOOK_ID/samples" | jq .

# Dans le builder web : trigger webhook.received → même webhook → champ templatable
# « Insert a value » doit proposer body.issue.title sous « Sample · … ».

# Workflow minimal : trigger + une réaction, référence {{ trigger.body.issue.title }}, activer, rappeler le hook
# puis GET /api/v1/runs pour voir le run.
```

Tests automatisés : `cd frontend && npm test`, `cd backend/shared-node && go test ./...`.

## Pénible

- Obtenir un token valide et un compte avec les services connectés pour la réaction de test.
- La gateway doit être en HTTPS ou localhost pour la copie presse-papiers sur la page `/webhooks` (sans impact sur ce spike).