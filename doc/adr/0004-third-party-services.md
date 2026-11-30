# ADR 0004 : Services tiers retenus : Linear, GitHub, Gmail, Discord, Telegram

- **Date** : 2026-11-30
- **Statut** : Accepté
- **Décideurs** : rayan-ouer, Valtyyy, aludnier, skl1017
- **Détail** : `doc/services.md` (à venir : accès, détection, limites, catalogue, démo)

> **Numérotation.** Des propositions précédentes réservaient les numéros 0004 à 0006, d'abord pour l'exécution des runs, puis pour les choix front / back / persistance. Aucun de ces ADR n'est écrit. On garde la règle « un numéro est attribué quand la décision est prise » : ce choix, décidé en premier, prend **0004**. Les suivants prendront 0005, 0006… dans l'ordre où ils seront décidés.

## Pourquoi un ADR

Les services conditionnent le barème (S, part d'OAuth2, A + R), le travail de `connector-service` et de `hook-service`, et la démo finale. Changer de service après le MVP coûte des nodes, des écrans et des tests.

## Contexte

- M = 4, donc il faut au moins 5 services disponibles sur les deux clients, dont au moins la moitié avec un accès accordé par OAuth2, et A + R ≥ 10.
- Le sujet valorise des services réellement utilisés par l'équipe et pénalise ceux choisis « pour le compte ».
- La stack tourne en local (Compose) : les webhooks entrants demandent une URL publique, le polling est donc le mode par défaut au MVP.
- Google est déjà le fournisseur OIDC de connexion ([canvas d'architecture](assets/0001-AREA_architecture_micro-services.html)).

## Alternatives considérées

- **Google Calendar et Trello** (utilisés dans l'exemple du canvas) : cas d'usage valables, mais pas des outils du quotidien de l'équipe. Remplacés par Linear (tickets) et Telegram (notification mobile). Le workflow d'exemple du canvas est à mettre à jour.
- **Slack au lieu de Discord** : API et OAuth2 excellents, mais l'équipe vit sur Discord ; une démo sur un outil qu'on n'utilise pas teste moins bien. Rejeté pour ce projet.
- **Plus de services Google (Drive, Calendar)** pour gonfler S à peu de frais avec le même OAuth2 : rejeté, le sujet ne valorise pas le nombre sans usage.
- **Outlook (Microsoft Graph)** : Microsoft est prévu comme second fournisseur OIDC (ADR 0001), donc l'intégration serait proche. Mais le cas d'usage ferait doublon avec Gmail, et l'équipe n'utilise pas Outlook au quotidien. Rejeté.
- **Notion** : OAuth2 disponible et cas d'usage crédible (base de connaissances), mais il recouvre en partie Linear pour le suivi du travail, et n'est pas un outil central de l'équipe. Rejeté.

## Décision

| Service | Accès | Détection (MVP → final) | Compte OAuth2 |
|---|---|---|---|
| Linear | OAuth2 (+PKCE), refresh token | polling GraphQL → webhooks HMAC | ✅ |
| GitHub | OAuth2 (OAuth App recommandée) | polling ETag → webhooks HMAC | ✅ |
| Gmail | OAuth2 Google offline | polling `history.list` (curseur `historyId`) | ✅ |
| Discord | flux OAuth2 Discord (`bot` / `webhook.incoming`), credential d'application | polling REST du salon | ⚠️ défendable, non nécessaire |
| Telegram | bot token + liaison du `chat_id` par deep link | `getUpdates` global → `setWebhook` | ❌ |

- **3 services OAuth2 certains sur 5 : critère respecté sans compter Discord.**
- Catalogue proposé : 7 Actions + 8 REActions = 15, dont un socle de 11 (≥ 10).
- Démo : `github.issue_opened` → `linear.create_issue` → condition `critical` → Discord, Telegram, Gmail, commentaire GitHub (5 REActions).

## Conséquences acceptées

**Positives**

- Trois mécanismes d'accès (OAuth2 avec refresh, OAuth2 sans expiration, credential d'application) : `connector-service` et `meta.requires` sont éprouvés sur des cas variés.
- REST et GraphQL : `Node<T, U>` est validé sur deux styles d'API.
- Un vrai cas d'usage pour l'équipe, testé tous les jours.

**Négatives (assumées)**

- **Aucune marge sur S** : si un service manque sur Android, le critère tombe. Tout service doit être connectable et visible sur les deux clients.
- Telegram avec un bot unique impose **un poller global** qui répartit les mises à jour par `chat_id`, à côté du modèle « un poll par souscription » de `hook-service`.
- Gmail reste en mode Testing : 100 utilisateurs de test, **refresh token de 7 jours**, scope `gmail.readonly` restreint. Il faut reconnecter avant la démo.
- Discord et Telegram reposent sur des secrets d'application (bot tokens) à gérer hors de `connector_db`.
- Linear et GitHub déconseillent le polling : il faut le justifier (intervalle, ETag) et prévoir les webhooks pour le rendu final, avec un tunnel pour la démo.
