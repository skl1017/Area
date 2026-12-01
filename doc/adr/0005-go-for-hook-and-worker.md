# ADR 0005 : Go pour `hook-service` et Worker (module `shared` / `area-nodes`)

- **Date** : 2026-11-30
- **Statut** : Accepté
- **Décideurs** : rayan-ouer, Valtyyy, aludnier, skl1017

## Pourquoi un ADR

ADR 0001 fixe un Worker générique et un `hook-service` qui s’appuient sur le même catalogue de nodes (`area-nodes` / module `shared`). Ces deux composants doivent donc partager du code métier (définitions, factory, parsing de triggers). Le langage choisi pour l’un l’est pour l’autre. Cet ADR compare les options et justifie Go.

## Contexte

- Architecture retenue (ADR 0001) : micro-services + RabbitMQ + Workers stateless. `hook-service` surveille les triggers (polling, webhooks) et publie des jobs ; le Worker consomme la file, exécute les nodes et appelle `connector-service` pour les credentials.
- Les définitions de nodes (classe abstraite `Node`, inputs/outputs typés, `TriggerNode`, `Condition`, registre / factory depuis JSON) vivent dans un **module partagé**, pas dans un SDK multi-langages. Worker et Hook doivent donc être **dans le même langage**.
- Charge typique de ces deux services : beaucoup d’I/O concurrente (HTTP vers APIs tierces, consommation RabbitMQ, timers de polling, webhooks entrants), scaling horizontal des Workers, démarrages fréquents de processus légers.
- Ambition pédagogique : un langage différent par micro-service ailleurs (ex. Auth en JS), tout en gardant une stack cohérente là où le partage de code est non négociable.
- Spike déjà exploré : serveur Go (Gin) sur `spike/go-server`.

## Critères de comparaison

| Critère | Pourquoi il compte ici |
|---|---|
| Partage de code natif | Un seul module `shared` importable par Hook et Worker, sans FFI ni génération multi-langues |
| Concurrence I/O | Polling parallèle, webhooks, N Workers consommant RabbitMQ |
| Empreinte déploiement | Images Workers à scaler horizontalement (Compose / K8s) |
| Temps de démarrage | Workers lancés à la demande, cold start faible |
| Courbe d’apprentissage / délai MVP | 4 personnes, ~4 semaines jusqu’au MVP |
| Écosystème HTTP / AMQP / JSON | Clients HTTP, RabbitMQ, (dé)sérialisation du graphe de workflow |

## Alternatives considérées

### A. TypeScript / Node.js (envisagée, rejetée pour Hook + Worker)

Même langage pour Hook et Worker, module `shared` en npm/workspace. Auth pourrait rester en JS (réutilisation possible).

**Ce qu’on a observé** : excellent DX, écosystème npm riche pour OAuth et APIs. Event loop efficace pour de l’I/O pure. Partage de code trivial via monorepo.

**Limites pour ce couple de services** : un handler CPU (gros JSON, transformations) bloque la boucle d’événements du process ; le parallélisme multi-cœurs demande des worker threads ou plusieurs process. Image et runtime Node plus lourds qu’un binaire statique. Pour un Worker qui exécute beaucoup de nodes en parallèle et un Hook qui gère timers + webhooks, le modèle goroutine / scheduler multi-cœur colle mieux.

**Rejetée pour Hook + Worker**, pas pour tout le backend : Auth (et d’éventuels BFF) peuvent rester en JS.

### B. Python (envisagée, rejetée)

Module partagé en package Python ; FastAPI pour Hook, workers consommant RabbitMQ.

**Ce qu’on a observé** : prototypage rapide, libs HTTP nombreuses. Évoqué aussi pour une éventuelle AI Node (LangGraph).

**Rejetée pour Hook + Worker** : GIL et modèle async moins adaptés au scaling dense de Workers concurrents ; images plus lourdes ; typage et packaging moins confortables pour un module `shared` partagé entre deux binaires de prod. Une AI Node Python pourrait rester un worker spécialisé plus tard, hors du chemin critique Hook + Worker générique.

### C. Rust (envisagée, écartée pour le MVP)

Concurrence et perf excellentes, binaire unique, bon fit cloud-native.

**Écartée pour ce projet** : temps de compilation trop élevés pour 4 semaines et un catalogue ≥ 10 nodes. Le spike SSE en Rust montre que l’équipe peut l’utiliser ponctuellement, pas comme langage commun Hook + Worker + `area-nodes`.

### D. Go (retenue)

Décrite ci-dessous.

## Décision

**`hook-service` et le Worker sont implémentés en Go**, et partagent un module Go commun (`shared` / `area-nodes`) dans le même module (ou workspace) Go.

Raisons retenues :

1. **Contrainte de partage** : Hook a besoin des mêmes définitions de triggers (`poll`, `parseWebhook`) et du même registre/factory que le Worker pour désérialiser le graphe JSON. Un package Go importé des deux côtés évite la duplication et un SDK multi-langues.
2. **Concurrence native** : goroutines et channels permettent de traiter en parallèle polling, webhooks, consommation RabbitMQ et appels HTTP aux nodes / `connector-service`, sans event loop unique ni threads OS coûteux. Adapté aux Workers stateless scalés horizontalement (ADR 0001).
3. **Déploiement micro-services** : binaire unique (souvent sans runtime), images petites, démarrage rapide — pertinent pour des Workers répliqués et des services sur Kubernetes / Compose. Go est largement utilisé dans l’écosystème cloud-native (dont une grande partie des projets CNCF).
4. **Alignement avec la discussion d’archi** : proposition d’équipe déjà actée en réunion (Hook + Worker en Go ; Auth éventuellement en JS).

Périmètre explicite :

- **Inclus** : `hook-service`, Worker(s), package `shared` / `area-nodes` (types Node, Trigger, Condition, registry, catalogue).
- **Hors scope de cet ADR** : langage de `auth-service`, `workflow-service`, `run-service`, `connector-service`, clients web/Android. Ils peuvent diverger tant qu’ils communiquent via HTTP / JWT / RabbitMQ.

## Conséquences acceptées

**Positives**

- Une seule implémentation par node ; Hook et Worker ne peuvent pas diverger sur le contrat d’un trigger ou d’une action.
- Scaling des Workers sans multiplier les runtimes lourds ; bonne densité CPU/mémoire sous charge I/O concurrente.
- Typage statique et compile-time pour le graphe de nodes et le module partagé.
- Cohérence avec le spike Go déjà présent dans le dépôt.

**Négatives (assumées)**

- Deux langages au minimum dans le backend si Auth (ou d’autres services) restent en JS : tooling et revue de code à double.
- Écosystème OAuth / SDKs officiels parfois plus riches en JS ou Python : wrappers HTTP à écrire côté Go pour certains providers.
- L’équipe doit monter en compétences Go (concurrence, modules, tests) tôt dans le planning.
- Une AI Node basée sur LangGraph (Python) ne vivra pas dans le même binaire Worker : il faudrait un chemin d’exécution dédié plus tard, hors MVP.

## Liens

- ADR 0001 : [0001-distributed-architecture-with-workers.md](0001-distributed-architecture-with-workers.md) (Worker générique, `area-nodes`, `hook-service`)
- Spike Go : branche `spike/go-server`
- Références externes (pourquoi Go pour micro-services / cloud) :
  - [Go for Cloud & Network Services](https://go.dev/solutions/cloud)
  - [Golang vs Node.js — concurrence et micro-services](https://www.netguru.com/blog/golang-vs-node)
  - [Go-ing to the Cloud (CACM) — goroutines](https://cacm.acm.org/opinion/go-ing-to-the-cloud/)
