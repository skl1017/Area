# Contribuer à AREA

Ce guide explique comment étendre le produit : ajouter une Action, une REAction, un trigger ou un service tiers, et faire évoluer un contrat. Pour lancer la stack, voir le [README](README.md) ; pour comprendre le moteur, [`doc/workflow.md`](doc/workflow.md).

## Avant de commencer

- **Branches** ([ADR 0003](doc/adr/0003-branching-policy.md)) : `main` est protégée. Une branche courte par ticket, depuis `main`, préfixée `feat/`, `fix/`, `docs/`, `adr/` ou `spike/`. Rebase sur `main` en cas de conflit.
- **Commits** : [Conventional Commits](https://www.conventionalcommits.org/), en anglais, à l'impératif : `feat: add discord.send_message`.
- **PR** : en français, courte, avec le template du dépôt et `Closes #N`. Une approbation et une CI verte sont exigées.
- **Langues** : code, commentaires et commits en anglais ; ADR, issues, PR et docs en français.
- **Vérifier avant de pousser** (tout tourne dans Docker, rien à installer) :

```sh
make lint       # lint et format de tous les langages, comme la CI
make fmt        # reformate en place
make test-go    # tests de shared-node, serviceauth, hook et worker
make test-python test-rust
```

## Où vit le code d'un node

Toute Action, REAction et condition est écrite **une seule fois**, en Go, dans `backend/shared-node` (le module `area-nodes`). Seul le Worker exécute ce code. Les autres services et les clients n'en voient que le **catalogue** JSON, généré depuis le registre et servi sur `/api/v1/catalog` et `/about.json`. Ajouter un node ne demande donc aucun changement dans le moteur, dans workflow-service ni dans les clients : le builder construit ses formulaires depuis le catalogue.

```
backend/shared-node/
├── node.go, trigger.go     interfaces Node[T, U] et TriggerNode[T, U]
├── field.go                tags `area` → inputs et outputs du catalogue
├── errors.go               NodeError
├── context.go              NodeContext (jeton, client HTTP, logger, clé d'idempotence)
├── core/                   nodes intégrés (condition)
├── github/                 un dossier par service tiers
├── template/               parser {{ nodeId.key }}
└── nodes/
    ├── nodes.go            LE registre : une ligne par node
    ├── i18n/{fr,en}.json   libellés
    └── testdata/catalog.json   catalogue de référence (test d'instantané)
```

## Ajouter une Action ou une REAction

Exemple : une REAction triviale `core.uppercase` qui met un texte en majuscules. Comptez une quinzaine de minutes.

**1. Écrire le node** dans le dossier de son service, ici `backend/shared-node/core/uppercase.go` :

```go
package core

import (
	"context"
	"strings"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// UppercaseInput is one item to convert. Its tags declare the node's inputs.
type UppercaseInput struct {
	Text string `json:"text" area:"required,templatable,label=core.uppercase.text"`
}

// UppercaseOutput is the published item. Its tags declare the node's outputs:
// later nodes can reference {{ <nodeId>.text }}.
type UppercaseOutput struct {
	Text string `json:"text" area:"label=core.uppercase.result"`
}

type Uppercase struct{}

func NewUppercase(sharednode.NodeContext) sharednode.Node[UppercaseInput, UppercaseOutput] {
	return Uppercase{}
}

func (Uppercase) Meta() sharednode.Meta {
	return sharednode.Meta{
		Type:        "core.uppercase", // "<service>.<name>", stable
		Service:     "core",
		Kind:        sharednode.KindReaction,
		Version:     1,
		Cardinality: sharednode.CardinalityOne, // one output per input, same order
	}
}

func (Uppercase) Run(_ context.Context, items []UppercaseInput) ([]UppercaseOutput, error) {
	out := make([]UppercaseOutput, len(items))
	for i, it := range items {
		out[i] = UppercaseOutput{Text: strings.ToUpper(it.Text)}
	}
	return out, nil
}

// DryRun is called in test mode. This node has no side effect: same as Run.
func (u Uppercase) DryRun(ctx context.Context, items []UppercaseInput) ([]UppercaseOutput, error) {
	return u.Run(ctx, items)
}
```

**2. L'enregistrer** : une ligne dans `backend/shared-node/nodes/nodes.go`.

```go
sharednode.Register(r, core.NewUppercase)
```

**3. Ajouter ses libellés** dans `nodes/i18n/fr.json` et `nodes/i18n/en.json` : `<type>.name`, `<type>.description` et chaque `label` des tags.

```json
"core.uppercase.name": "Majuscules",
"core.uppercase.description": "Met un texte en majuscules",
"core.uppercase.text": "Texte",
"core.uppercase.result": "Texte en majuscules",
```

**4. Mettre à jour le catalogue de référence** et relire le diff :

```sh
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -e GOCACHE=/tmp/gocache \
  -v "$PWD/backend:/src" -w /src/shared-node golang:1.27-alpine go test ./nodes -update
git diff backend/shared-node/nodes/testdata/catalog.json
```

`make test-go` échoue tant qu'un libellé manque, qu'un tag est mal écrit ou que le catalogue de référence n'est pas à jour.

**5. Écrire un test** à côté du node (`uppercase_test.go`) : cas nominal, et chaque erreur qu'il peut renvoyer. Les nodes GitHub montrent comment simuler le fournisseur avec un faux `HTTPClient`.

**6. Vérifier dans la stack** : `make up`, puis le node apparaît dans `http://localhost/about.json` et dans le builder, sans autre changement.

Le commit ne touche que le node, son test, le registre, l'i18n et le catalogue de référence. S'il faut modifier autre chose, c'est que l'interface ne suffit pas : en parler avant.

### Référence des tags `area`

Chaque champ exporté des structs d'entrée et de sortie porte un tag `json` (la clé) et un tag `area`. Une option inconnue fait échouer le démarrage et les tests.

| Option | Sur | Effet |
|---|---|---|
| `label=<clé i18n>` | input, output | Obligatoire. Libellé affiché par les clients. |
| `required` | input | Valeur obligatoire. Absente à l'exécution : `MISSING_VALUE`, le run s'arrête. |
| `templatable` | input | Accepte des références `{{ nodeId.key }}`. |
| `secret` | input | Masqué (`"***"`) dans les logs et l'historique des runs. |
| `enum=a\|b\|c` | input | Valeurs permises ; libellés `<label>.<valeur>`. |
| `options` | input | Valeurs proposées par le fournisseur (ex. liste des dépôts) : le node implémente `OptionsProvider`. |
| `outputs` | input | Liste de chaînes : les clés que **cette instance** publie (node à sorties dynamiques, ex. extraction IA). Le type de sortie est alors une `map`. |
| `type=url\|email\|datetime\|string` | input, output | Précise le type d'un champ `string`. |

Le type du catalogue est déduit du type Go : `string`, `number` (entiers et flottants), `boolean`, `datetime` (`time.Time`), `array`, `object`, `file` (`sharednode.File`, pour les données non textuelles).

### Règles d'un node

- **Erreurs** : renvoyer une `*sharednode.NodeError` (`sharednode.NewError(code, message, retryable)`), jamais un item d'erreur. `retryable: true` seulement si réessayer peut réussir (limite de débit, panne du fournisseur) ; une entrée invalide ou un accès refusé ne l'est pas. Une erreur non typée est traitée comme retryable. Voir [`doc/workflow.md`](doc/workflow.md#sémantique-des-échecs).
- **Cardinalité** : `CardinalityOne` renvoie exactement un item par item reçu, dans l'ordre. `CardinalityMany` reçoit un item à la fois et peut en renvoyer 0 ou N (ex. « lister les pièces jointes »). Une liste vide arrête la branche sans erreur.
- **`DryRun`** n'a aucun effet chez le fournisseur et renvoie des sorties plausibles de la même forme.
- **Réseau** : n'utiliser que `NodeContext.HTTP` (timeouts et protections injectés par le Worker) et `NodeContext.Credentials` pour le jeton. Le contexte reçu porte le timeout de 30 s : le transmettre aux appels.
- **Idempotence** : si le fournisseur accepte une clé d'idempotence, lui passer `nc.IdempotencyKey(i)` pour l'item `i`.
- **Constructeur** : il est appelé une fois au démarrage avec un `NodeContext` vide, pour lire `Meta` ; il ne doit pas s'en servir.

## Ajouter un trigger (Action)

Un trigger implémente `TriggerNode[T, U]` : `T` est sa configuration, `U` les données d'un événement, publiées comme sorties du trigger dans le run.

```go
func (t IssueOpened) PollInterval() time.Duration { return sharednode.DefaultPollInterval }

// Poll returns the events that appeared after cursor, and the new cursor.
func (t IssueOpened) Poll(ctx context.Context, config IssueOpenedConfig, cursor string) (
	[]sharednode.TriggerEvent[IssueOpenedEvent], string, error)
```

- **Curseur vide = baseline** : ne renvoyer **aucun** événement, seulement le curseur courant. L'historique antérieur à l'activation n'est jamais rejoué.
- **`Key`** de chaque événement : un identifiant stable du fournisseur (ex. `"<issueId>:opened"`). hook-service s'en sert pour ne jamais lancer deux runs pour le même événement.
- **Curseur** : chaîne opaque, propre au trigger (horodatage, dernier id, ETag…). Exemple complet : `backend/shared-node/github/issue_opened.go`.
- Enregistrement : `sharednode.RegisterTrigger(r, github.NewIssueOpened)`.

hook-service planifie les polls et le Worker les exécute : rien à changer ailleurs.

### Trigger alimenté par webhook

Pour un trigger sans `Poll`, implémenter `WebhookTrigger[T, U]` (`ParseWebhook` uniquement) et l'enregistrer avec `sharednode.RegisterWebhookTrigger`. Référence : `backend/shared-node/webhook/received.go`. La vérification HMAC du fournisseur reste dans hook-service (`backend/hook/internal/webhooksource/`) : le node ne voit que des en-têtes déjà normalisés (`X-Area-Event`, `X-Area-Delivery`).

Pour une **nouvelle source** de webhook côté hook-service : ajouter une implémentation `WebhookSource` (`Verify`, `ParseMeta`) et l'entrée dans le registre des sources ; pas de changement dans `shared-node` ni le Worker.

La condition (`core.condition`) est le seul node de `kind: condition` : le moteur route les items selon son `result`. On n'en ajoute pas d'autre.

## Ajouter un service tiers

1. **Déclarer le service** dans son dossier, puis l'ajouter au registre :

```go
// backend/shared-node/discord/discord.go
var Service = sharednode.Service{ID: "discord", Auth: sharednode.AuthOAuth2}
```

```go
r.AddService(discord.Service)  // nodes/nodes.go
```

2. **Libellé** : `services.<id>.name` dans `nodes/i18n/{fr,en}.json`.
3. **Nodes** : chacun déclare `Requires: &sharednode.Requires{Connection: "discord", Scopes: []string{…}}`. Le registre refuse un service OAuth2 sans node qui en dépend, ou un node qui dépend d'un service non déclaré.
4. **OAuth2** : connector-service est générique, il lit la configuration de chaque fournisseur dans son environnement. Ajouter le groupe de variables dans `backend/connector/.env.example` (modèle commité) et dans `backend/connector/.env` (valeurs réelles, jamais commitées, chargées par Compose) :

```sh
OAUTH2_DISCORD_CLIENT_ID=
OAUTH2_DISCORD_CLIENT_SECRET=
OAUTH2_DISCORD_AUTHORIZATION_URL=https://discord.com/oauth2/authorize
OAUTH2_DISCORD_TOKEN_URL=https://discord.com/api/oauth2/token
OAUTH2_DISCORD_REDIRECT_URI=http://localhost/api/v1/connections/discord/callback
OAUTH2_DISCORD_SCOPES=identify
OAUTH2_DISCORD_PKCE=true
OAUTH2_DISCORD_CLIENT_AUTH_METHOD=client_secret_post
```

L'URI de redirection déclarée chez le fournisseur doit être identique à `OAUTH2_<SERVICE>_REDIRECT_URI`. Détails : [`backend/connector/README.md`](backend/connector/README.md).

Les clients listent les services depuis le catalogue : aucun service n'est codé en dur côté web ou mobile.

## Modifier un node existant

- Un changement des inputs ou des outputs **incrémente `Version`** dans `Meta`.
- Un changement incompatible (input requis ajouté, sortie retirée, type changé, node supprimé) fait passer en `needs_update` les workflows qui l'utilisent, au prochain démarrage du Worker. Leurs propriétaires doivent les réenregistrer avant de les réactiver. Éviter quand une option compatible existe (nouvel input optionnel, nouvelle sortie).
- Relancer `go test ./nodes -update` et relire le diff du catalogue.

## Modifier une API ou un événement

Les contrats sont écrits **avant** le code :

- HTTP : `doc/api/v0/<service>.openapi.yaml`. Erreurs en `application/problem+json` ; conventions dans [`doc/api/README.md`](doc/api/README.md). Les clients régénèrent leurs types : `cd frontend && npm run generate -w @area/shared`.
- Événements RabbitMQ : `doc/api/v0/*.asyncapi.yaml`. Tout nouvel événement y est défini d'abord.
- Base de données : une migration dans le service concerné (voir [`doc/persistence.md`](doc/persistence.md)), jamais d'accès à la base d'un autre service.
- Décision structurante : un ADR ([`doc/adr/README.md`](doc/adr/README.md)).

## Ce qu'il ne faut pas faire

- Écrire la logique d'un node ailleurs que dans `backend/shared-node`, ou écrire un catalogue à la main.
- Coder en dur une liste de services ou de nodes dans un client.
- Évaluer une expression dans un template : la grammaire reste `{{ nodeId.key }}`.
- Lire la base d'un autre service, ou appeler une route `/internal/*` depuis un client.
- Pousser sur `main`, ou forcer un push sans accord.
