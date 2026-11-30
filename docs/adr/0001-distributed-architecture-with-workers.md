# ADR 0001 : Moteur de workflows distribué, à Worker générique piloté par RabbitMQ

- **Date** : 2026-11-30
- **Statut** : Accepté
- **Décideurs** : [à compléter : les 4 membres de l'équipe]

## Pourquoi un ADR

Le choix du moteur d'exécution des workflows conditionne tout le reste : découpage en services, déploiement, ajout de nouvelles actions et réactions. Un monolithe puis deux architectures distribuées ont été envisagés. Cet ADR garde la trace de ce qui a été comparé et de pourquoi l'une a été retenue, pour que l'équipe (et les correcteurs) puissent comprendre et contester la décision plus tard. Il tient lieu d'ADR obligatoire sur le moteur de workflows.

## Contexte

- Équipe de 4 personnes, environ 4 semaines jusqu'au MVP (stack Compose, login local + un provider OIDC, un service OAuth2 en polling, workflow trigger + 2 réactions + condition).
- Le sujet exige au final au moins 5 services tiers et au moins 10 actions/réactions (S ≥ M+1, A+R ≥ 2M+2), ainsi qu'un workflow d'au moins 4 réactions pour la démo.
- Les triggers doivent pouvoir réagir vite (polling et webhooks), et un même type d'action sera utilisé par de nombreux utilisateurs en parallèle.

## Alternatives considérées

### A. Monolithe en clean architecture (envisagée, rejetée)

Une seule application et une seule base, organisée en couches : controllers (HTTP) → domain services → domaine → repositories. Les actions et réactions seraient des classes du domaine, exécutées dans le même processus que l'API.

**Ce qu'on a observé** : c'est la solution la plus simple à opérer et à déboguer. Un seul déploiement, des transactions locales au lieu de l'outbox et de la cohérence à terme, pas de bus de messages à surveiller, des appels de fonction au lieu d'appels réseau. Pour 4 personnes en 4 semaines, c'est un vrai atout.

**Rejetée pour ce projet** parce que l'exécution des workflows (polling, webhooks, appels aux API tierces, retries) tournerait dans le même processus que l'API : un node lent ou une vague de triggers ralentit les utilisateurs, et on ne peut pas augmenter la capacité d'exécution sans dupliquer toute l'application. Les retries et la dead-letter seraient à réimplémenter à la main. [à compléter : autres raisons de l'équipe, par ex. objectif pédagogique ou attente du sujet sur les systèmes distribués]

Ce rejet porte sur le déploiement en un seul bloc, pas sur l'organisation du code : la séparation controller / service / domaine / repository reste applicable, et conseillée, **à l'intérieur de chaque micro-service**.

### B. « Node master » et un container dédié par node (explorée, rejetée)

Schéma manuscrit de l'équipe :

![Schéma de l'architecture « node master »](assets/0001-architecture-node-master.png)

- **Job vs node** : un *job* est une action qu'on veut exécuter (ex. `sendGmailMessage` avec `{recipient, message}`), une *node* est le container sur lequel elle s'exécute. Deux jobs `sendGmailMessage` d'utilisateurs différents utilisent la même node. Le schéma note que cette séparation est cruciale : sans elle, 50 utilisateurs de `sendGmailMessage` donneraient 50 nodes.
- **Chaque node est un container dédié** qui écoute et expose une route HTTP propre (ex. `POST /sendMessage` appelant un client Gmail). Il n'y a pas de worker générique.
- **Un node master** orchestre toutes les nodes « esclaves » : il les crée, surveille leur health, appelle leurs endpoints et les arrête. À l'initialisation, il lit la config de chaque service implémenté par les devs (nom, paramètres…), en construit un catalogue et l'expose (ex. `GET /catalog`) pour que le client sache ce qu'il peut construire.
- Quand un client ajoute un job à son workflow, le master crée le job, l'ajoute à son graphe et vérifie si la node cible est présente et disponible, sinon il en crée une.
- **Actions** (point d'entrée, via un hook, ex. écoute en temps réel de la boîte Gmail) et **réactions** (traitent une entrée et produisent une sortie : condition, agent, encodeur…). Exemple de graphe : action Gmail → réaction `encodeString` → réaction `sendGmailMessage`.
- Pour le temps réel, plutôt que d'interroger les nodes en boucle, le master expose une route sur laquelle les nodes actions font un `POST` dès qu'elles reçoivent un message, « un peu comme une queue ».
- **Entrées/sorties** : les jobs ne communiquent jamais entre eux ; le master les appelle et récupère leur valeur de retour. Un job dans le graphe porte `in` (job précédent), `out: [Job]` (jobs suivants), `nodeId` et `output` (résultat, lu par les jobs suivants). Le format de passage du payload restait ouvert.

**Ce qu'on a observé** : l'isolation par node est nette et le modèle est lisible, mais le master concentre l'orchestration, le cycle de vie des containers, le health-check, le routage et la réception des événements : c'est un point unique de défaillance et un composant lourd à écrire. Chaque nouvelle action ou réaction implique un container, une image, une route HTTP et sa supervision, ce qui multiplie le travail pour atteindre ≥ 10 actions/réactions. Le temps réel repose sur des `POST` sans file durable, donc sans retry ni dead-letter natifs. [à compléter : résultats concrets d'un éventuel PoC, s'il y en a eu]

**Rejetée pour ce projet**, pas en général : avec 4 personnes et 4 semaines, le coût d'un orchestrateur de containers maison et d'un container par node n'est pas soutenable. L'approche resterait défendable pour des nodes aux dépendances très hétérogènes ou nécessitant une isolation forte.

### C. Micro-services + Worker générique sur RabbitMQ (retenue)

Décrite ci-dessous.

## Décision

- **Gateway Traefik** (`/api/v1`, `/hooks`, `/api/docs` avec OpenAPI agrégée) devant **5 micro-services, chacun avec sa base** : `auth-service`, `connector-service`, `workflow-service`, `run-service`, `hook-service`. Aucune base partagée : un service passe par l'API ou les événements d'un autre.
- **RabbitMQ** : `area.jobs` (direct) pour le travail à faire, `area.events` (topic) pour les faits accomplis, avec retry et DLX. Tous les messages passent par là.
- **Worker ×N, stateless, seul à exécuter le code des nodes.** Il consomme les jobs (`trigger.poll`, `workflow.run`…), exécute `run`, `poll` ou `parseWebhook` et publie `run.started`, `run.step.*`, `run.finished`.
- **Bibliothèque partagée `area-nodes`** : `Node<T, U>` (`inputs`, `outputs`, `run(items)`), `TriggerNode` (`poll`, `parseWebhook?`), `Condition` (le moteur route l'item), et `NodeRegistry` (`register`, `create`, `toCatalog`). Une seule implémentation par node ; seule sa description quitte le Worker.
- **Catalogue JSON généré** depuis le registre et publié vers `workflow-service`, qui valide et l'expose (`/about.json`, `/api/v1/catalog`, ETag = hash du catalogue). Web et Android affichent des formulaires dynamiques à partir du catalogue et n'exécutent rien.
- **Sécurité** : `auth-service` émet des JWT EdDSA (avec `kid`) et publie `/.well-known/jwks.json` ; les autres services vérifient localement. OIDC (Google, Microsoft) répond à « qui est l'utilisateur » dans `auth-service` ; OAuth2 + refresh, tokens chiffrés AES-256-GCM, répond à « ce que l'app peut faire » dans `connector-service`.
- `hook-service` déduplique les événements (`seen_events` + outbox dans une même transaction) avant de publier `workflow.run`.

## Conséquences acceptées

**Positives**

- Ajouter une action ou une réaction revient à écrire une classe dans `area-nodes` et l'enregistrer : pas de nouveau container, pas de nouvelle route. C'est ce qui rend ≥ 10 actions/réactions atteignable.
- On scale en ajoutant des Workers ; un Worker qui tombe ne perd pas le job (la file le garde, retry puis DLX).
- 50 utilisateurs d'une même action ne créent rien de plus que 50 messages.
- Le catalogue ne peut pas diverger du code, puisqu'il en est généré.

**Négatives (assumées)**

- Pas d'isolation par node : un node buggé ou gourmand partage le processus Worker avec les autres. [à compléter : timeouts / limites prévus]
- Toutes les dépendances des nodes vivent dans une même image Worker, qui grossit avec le catalogue.
- RabbitMQ devient une brique d'infrastructure critique à opérer et à surveiller.
- Par rapport au monolithe, on perd en simplicité : cinq bases et un bus d'événements imposent de la cohérence à terme (outbox, idempotence) et compliquent le débogage.
- Ajouter un node impose de redéployer les Workers et de republier le catalogue.

## Liens

- Canvas d'architecture : [AREA_architecture_micro-services.html](assets/0001-AREA_architecture_micro-services.html)
- Schéma de l'alternative explorée (B, « node master ») : [0001-architecture-node-master.png](assets/0001-architecture-node-master.png) ([source Excalidraw](https://excalidraw.com/#room=7d3bd38d65544433de7f,nDdS4P9XwgvM2JoVewZ3LQ))
