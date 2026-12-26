# ADR 0011 : Trigger « Webhook reçu » et webhooks utilisateur

- **Date** : 2026-12-26
- **Statut** : Proposé
- **Décideurs** : rayan-ouer, Valtyyy, aludnier, skl1017
- **Ticket** : T130 (#134)

## Pourquoi un ADR

Les webhooks entrants touchent `hook-service`, le Worker, le catalogue (`webhook.received`), la gateway et les parcours GitHub / Linear. ADR 0004 prévoyait le passage du polling aux webhooks HMAC pour Linear et GitHub ; ce ticket introduit un modèle différent de celui décrit initialement dans `ARCHITECTURE.md` (secret lié à la souscription, HMAC dans le Worker). Il faut figer les règles avant d'implémenter.

## Contexte

- Au MVP, Linear et GitHub ne sont détectés qu'en **polling** (`github.issue_opened`, triggers Linear, etc.). Ça suffit en local sans URL publique.
- Pour le rendu final et la démo, l'utilisateur doit pouvoir **créer une URL** chez AREA, configurer le même secret chez le provider, et déclencher des workflows via `webhook.received` sans abandonner les triggers en polling.
- Le sujet impose des webhooks signés (critère T130 : accepté si signé, refusé sinon).
- Le Worker reste le seul exécuteur de `parseWebhook` / `Poll` sur `area-nodes`, mais la **vérification HMAC** doit avoir lieu avant toute écriture en base (outbox, exemples), pour ne pas enregistrer ni relayer des requêtes forgées.

## Alternatives considérées

- **Un webhook par souscription** (`POST /hooks/{subscriptionId}`, secret sur la ligne `trigger_subscription`, HMAC dans le Worker via `parseWebhook`) : simple sur le papier, aligné avec l'ancien `ARCHITECTURE.md`, mais mélange gestion OAuth / polling et réception HTTP, et expose la vérification après enqueue. **Rejetée** pour ce projet au profit d'une ressource dédiée et d'une vérif dans hook-service.
- **Remplacer les triggers GitHub / Linear par le seul `webhook.received`** : moins de nodes, mais casse les workflows déjà en polling et oblige tout le monde à exposer une URL. **Rejetée** : les triggers polling existants restent ; webhooks en complément.
- **Filtrer les types d'événements côté AREA** (whitelist par webhook) : réduit les runs inutiles, mais duplique la configuration déjà faite chez GitHub / Linear. **Rejetée** au MVP : filtrage par condition sur `{{ trigger.event }}` ou un webhook par usage.
- **Secret optionnel** (accepter les appels non signés si l'utilisateur n'a pas encore enregistré de secret) : facilite les tests, **rejetée** — le critère de fin exige le refus des appels non signés.

## Décision

1. **Ressource `webhook`** (table dédiée, API `GET/POST/PATCH/DELETE /api/v1/webhooks`, réception `POST /hooks/{webhookId}`). L'utilisateur choisit une **source** (`github`, `linear`, `custom`) qui détermine comment vérifier la signature et extraire le type d'événement. Le secret webhook est chiffré au repos (`HOOK_ENCRYPTION_KEY`, AES-256-GCM) ; il n'est jamais renvoyé par l'API (`hasSecret` uniquement).

2. **Trigger catalogue `webhook.received`** (`AuthNone`) : entrée `webhookId` (UUID), sorties `event` (texte) et `body` (objet JSON). Clé de déduplication : en-tête normalisé `X-Area-Delivery`. Le node ne connaît pas GitHub ni Linear.

3. **Souscription en `mode = webhook`** lorsqu'un workflow actif utilise ce trigger ; le scheduler ne claim que `mode = poll'`. Même chaîne ensuite : job `trigger.webhook` → Worker (`WebhookTrigger` / `webhook.received`) → `trigger.polled` → `seen_events` → `workflow.run`.

4. **Vérification dans hook-service**, avant transaction (échec → **401**, rien n'est écrit). **GitHub / Linear** : HMAC sur le corps brut via `POST /hooks/{webhookId}` uniquement (refus si un segment `token` est présent dans l'URL). GitHub : `X-Hub-Signature-256` ; Linear : `Linear-Signature` + fraîcheur du timestamp. **`custom`** : token secret dans l'URL (`POST /hooks/{webhookId}/{token}`), généré aléatoirement à la création, stocké chiffré comme les autres secrets ; comparaison en temps constant ; pas de HMAC côté client (équivalent « Catch Hook » Zapier). Rotation via `POST /api/v1/webhooks/{webhookId}/rotate-token`. Le `ping` GitHub est ignoré (200, pas de job ni d'exemple). Le Worker ne reçoit que des requêtes déjà authentifiées, avec `X-Area-Event` et `X-Area-Delivery` normalisés.

5. **Exemples par type d'événement** (`webhook_samples`, clé `(webhook_id, event)`) pour alimenter le builder ; un appel signé est conservé même sans workflow lié.

6. **Triggers polling GitHub / Linear inchangés** (écart assumé avec la ligne « polling → webhooks » d'ADR 0004, qui visait la feuille de route produit, pas la suppression du polling).

Contrats : `doc/api/v0/hook.openapi.yaml`, événement `trigger.webhook` dans `doc/api/v0/trigger.asyncapi.yaml`.

## Conséquences acceptées

**Positives**

- URL et secret gérés une fois, réutilisables par plusieurs workflows (via le même `webhookId` dans la config du trigger).
- Aucune requête non vérifiée dans l'outbox ni dans RabbitMQ.
- Ajout d'une source (ex. Stripe) = implémentation dans hook-service + entrée registre, sans migrer `area-nodes` ni le Worker.

**Négatives (assumées)**

- **Deux chemins** pour GitHub / Linear (polling et webhook) jusqu'à ce que l'équipe décide éventuellement de déprécier l'un d'eux.
- Doc alignée en PR 3 T130 (`ARCHITECTURE.md`, `doc/workflow.md`, `doc/persistence.md`, README, hook-service).
- Pas de rejoue des appels perdus pendant une panne ; relivraison GitHub avec le même id de livraison ne relance pas un run.
- Derniers corps d'exemple stockés **en clair** en base (lisibles uniquement par le propriétaire).
- Pour `custom`, le secret tient dans l'URL (`hookUrl`) : compromis assumé face au HMAC (fuite d'URL = accès webhook) ; `webhookId` reste non secret et la rotation invalide l'ancien token sans changer les workflows liés.