# Exigences additionnelles : où observer chaque critère

Sélection du groupe : 18 points pour un minimum de D ≥ 8 (équipe de 4). Une feature ne compte que si **tous** ses critères sont observables. Les critères sont ceux du document « Additional features » du sujet, traduits.

| Feature | Points | État |
|---|---|---|
| [ENG-ASYNC](#eng-async--exécution-asynchrone) | 3 | Livrée, démonstration à rédiger (T072) |
| [SYS-OBS](#sys-obs--observabilité) | 3 | 2 critères sur 6 |
| [ENG-EXT](#eng-ext--connecteurs-extensibles) | 2 | 3 critères sur 5 |
| [ENG-TEMPLATES](#eng-templates--modèles-partageables) | 3 | 5 critères sur 5 |
| [AI-NODE](#ai-node--node-ia-autonome) | 3 | Mécanisme des clés prêt, node à faire |
| [AI-MULTIMODAL](#ai-multimodal--entrées-multimodales) | 2 | À faire |
| [AI-EVAL](#ai-eval--évaluation-du-modèle) | 2 | À faire (dépend d'AI-NODE) |

États : **Livré** (observable aujourd'hui, procédure ci-dessous), **Partiel**, **À faire** (ticket indiqué). Les commandes supposent la stack lancée (`make up`) et un jeton d'accès dans `$TOKEN` (`POST /api/v1/auth/login`).

## ENG-ASYNC : exécution asynchrone

| # | Critère | Où l'observer | État |
|---|---|---|---|
| 1 | L'exécution continue hors de la requête qui l'a déclenchée, qui répond avant la fin. | `POST /api/v1/workflows/{id}/test` répond `202 { runId }` aussitôt ; le run se déroule ensuite (`GET /api/v1/runs/{runId}`, ou le flux `/events`). Les runs `live` sont lancés par hook-service, sans aucune requête HTTP. | Livré |
| 2 | Un broker existant porte le travail en attente, choix justifié. | RabbitMQ, queue `q.workflow.run` (interface sur <http://127.0.0.1:15672> avec `make dev`). Justification : [ADR 0001](adr/0001-distributed-architecture-with-workers.md). | Livré |
| 3 | Un worker séparé du serveur peut être arrêté, du travail mis en file, puis relancé sans perte. | `docker compose stop worker`, lancer deux runs de test (les deux jobs attendent dans `q.workflow.run`, visibles dans l'interface RabbitMQ), `docker compose start worker` : les deux runs se terminent (`GET /api/v1/runs/{runId}`). Queue quorum durable et ack manuel : un job n'est retiré qu'une fois traité. | Livré, procédure filmée à faire (T072, #215) |
| 4 | Les attentes vers les tiers sont bornées par des timeouts documentés. | 30 s par node, 5 min par run : `backend/worker/internal/engine/engine.go` (`DefaultNodeTimeout`, `DefaultRunTimeout`), sémantique dans [`workflow.md`](workflow.md#sémantique-des-échecs). | Livré |
| 5 | La capacité du worker se change par configuration. | `WORKER_REPLICAS` (nombre de conteneurs) et `WORKER_PREFETCH` (jobs simultanés par conteneur) dans `.env` ; ou `docker compose up --scale worker=4`. | Livré |

## SYS-OBS : observabilité

| # | Critère | Où l'observer | État |
|---|---|---|---|
| 1 | Chaque run écrit un enregistrement persistant : AREA, utilisateur, durée, nodes exécutés avec entrées et sorties, résultat. | Tables `runs` et `run_steps` de `run_db` ; `GET /api/v1/runs/{runId}`. Alimentées par les événements `run.*` du Worker. | Livré |
| 2 | Un run terminé n'est jamais réécrit, et le mécanisme est expliqué. | Trigger PostgreSQL `runs_guard` : un `UPDATE runs SET status = 'running' WHERE …` sur un run terminé échoue. Explication : [`persistence.md`](persistence.md#run_db-run-service). Test : `backend/run/tests/test_immutability.py`. | Livré, démonstration à rédiger (T073, #182) |
| 3 | Nombre de runs, taux d'échec et durée exposés en HTTP dans un format lu sans adaptation par un outil du marché. | `/metrics` au format Prometheus, calculé depuis `run_db`. | À faire (T140, #186) |
| 4 | Un dashboard provisionné démarre avec la stack, rempli après quelques runs, sans réglage manuel. | Prometheus et Grafana dans Compose. | À faire (T141, #197) |
| 5 | Depuis le seul client web : volume sur une période et AREA qui échoue le plus. | Page web dédiée. | À faire (T142, #198) |
| 6 | Historique, métriques et vues web lisent un seul stockage. | `run_db` est le seul stockage des exécutions ; à vérifier une fois 3 à 5 livrés. | À faire (T143, #208) |

## ENG-EXT : connecteurs extensibles

| # | Critère | Où l'observer | État |
|---|---|---|---|
| 1 | Les nodes respectent une interface commune et documentée, validation et exécution comprises. | `Node[T, U]` et `TriggerNode[T, U]` dans `backend/shared-node/node.go` et `trigger.go`. Validation : inputs et outputs déclarés par les tags des structs, vérifiés au démarrage par le registre et à l'enregistrement par workflow-service. Exécution : `Run`, `DryRun`, `Poll`. Documenté dans [`HOWTOCONTRIBUTE.md`](../HOWTOCONTRIBUTE.md). | Livré |
| 2 | Les types de node s'enregistrent au démarrage, isolés de la logique d'exécution, sans chargement dynamique de code tiers. | Registre unique `backend/shared-node/nodes/nodes.go`, compilé dans le binaire du Worker. Le moteur (`worker/internal/engine`) ne connaît que `Registry.Lookup`. Aucun `plugin` Go ni chargement à chaud : `grep -rn '"plugin"' backend` ne renvoie rien. | Livré |
| 3 | L'ajout du dernier type de node n'a pas changé le moteur : son commit ne touche que le node et son enregistrement. | Dernier ajout : #244 (`github.create_issue`, `github.pull_request_opened`), qui ne touche que `shared-node/github`, le registre, l'i18n et le catalogue de test. Le commit final isolé est prévu avec le dernier node. | Partiel (T145, #199) |
| 4 | `HOWTOCONTRIBUTE.md` donne une procédure reproductible, et un node trivial est ajouté avec pendant la soutenance. | [`HOWTOCONTRIBUTE.md`](../HOWTOCONTRIBUTE.md#ajouter-une-action-ou-une-reaction) ; répétition chronométrée à faire. | Partiel (T145) |
| 5 | Une nouvelle Action ou REAction apparaît dans `about.json` sans second catalogue codé en dur ni changement de format. | Le Worker annonce le catalogue généré par le registre (`catalog.announced`) ; workflow-service le stocke et sert `/about.json` et `/api/v1/catalog` depuis lui. Les clients construisent leurs formulaires depuis ce catalogue. | Livré |

## ENG-TEMPLATES : modèles partageables

| # | Critère | Où l'observer | État |
|---|---|---|---|
| 1 | Export d'une AREA depuis le web en un fichier portable, sans identifiants ni jetons. | Page Workflows, bouton « Exporter » d'une ligne : télécharge `<nom>.area.json`. Aucun `connectionId` ni input `secret` : `grep connectionId <fichier>` ne renvoie rien. Même contenu par `GET /api/v1/workflows/{id}/export`. Format : [`workflow.md`](../backend/workflow/workflow.md#export-en-modèle). | Livré |
| 2 | Un autre utilisateur l'importe et la lie à ses propres abonnements. | Page Workflows, bouton « Importer » : choisir le fichier, puis un compte par service. Le workflow est créé désactivé. `POST /api/v1/workflows/import`. | Livré |
| 3 | Un abonnement manquant est nommé, et rien n'est créé. | Importer sans compte d'un service requis : le dialogue nomme le service et bloque l'import ; l'API répond 422 `CONNECTION_REQUIRED` sur `query.connections.<service>`. | Livré |
| 4 | Une définition modifiée ou invalide est refusée à l'import, et rien n'est créé. | Changer un caractère du fichier puis l'importer : 422 `TEMPLATE_SIGNATURE_INVALID`. Une définition invalide : 422 `WORKFLOW_INVALID`. | Livré |
| 5 | Le format est documenté et versionné, politique des anciennes versions comprise. | Sections [Export](../backend/workflow/workflow.md#export-en-modèle) et [Import](../backend/workflow/workflow.md#import-dun-modèle) de `workflow.md` : format, signature, versions et clés. | Livré |

## AI-NODE : node IA autonome

| # | Critère | Où l'observer | État |
|---|---|---|---|
| 1 | Un node IA participe au workflow et au mécanisme des clés. | — | À faire (T150, #137) |
| 2 | L'accès au modèle passe par une abstraction avec une implémentation réelle et une déterministe ; la bascule est de la configuration. | — | À faire (T150) ; fournisseur à décider (T106, #110) |
| 3 | Les runs déterministes sont reproductibles sans rien envoyer hors de la machine. | — | À faire (T150) |
| 4 | Le coût est borné (quota, timeout, taille), chaque limite montrée avec ce que voit l'utilisateur. | — | À faire (T152, #151) |
| 5 | Un travail identique répété ne refait pas d'appel sortant. | — | À faire (T152) |
| 6 | Un dry run montre ce qui serait envoyé, sans l'envoyer. | Le mode test appelle déjà `DryRun` sur chaque node ([`workflow.md`](workflow.md#exécution-dun-run)) ; reste le node IA. | À faire (T152) |
| 7 | Au moins deux cas d'usage avec entrées et sorties déclarées et des user stories crédibles. | — | À faire (T151, #213) |
| 8 | Les clés publiées sont déclarées par instance, et une référence à une clé non déclarée est refusée à l'enregistrement. | Mécanisme prêt : un input marqué `outputs` déclare les clés de l'instance (`shared-node/field.go`), et workflow-service refuse une référence hors de ces clés (`TEMPLATE_UNKNOWN_KEY`). Reste à l'utiliser dans le node IA. | Partiel (T151) |

## AI-MULTIMODAL : entrées multimodales

| # | Critère | Où l'observer | État |
|---|---|---|---|
| 1 | Un node transforme un son ou une image produite par un node précédent en texte publié par les clés, consommé ensuite. | — | À faire (T153, #171) |
| 2 | La représentation documentée des données non textuelles correspond au modèle de données. | Type `file` déjà présent dans `area-nodes` ; stockage à décider. | À faire (T019, #100) |
| 3 | Une implémentation déterministe renvoie deux fois le même texte, sans modèle. | — | À faire (T153) |
| 4 | Des limites de taille et de durée refusent un contenu trop gros, en nommant la limite. | — | À faire (T154, #188) |
| 5 | Un format non pris en charge est refusé au node et termine le run dans l'état documenté, sans casser la chaîne. | Le run passerait `failed` avec une `NodeError` non retryable ([`workflow.md`](workflow.md#sémantique-des-échecs)). | À faire (T154) |
| 6 | Rétention et emplacement des contenus indiqués, et vérifiables quand ils sont conservés. | — | À faire (T154) |

## AI-EVAL : évaluation du modèle

| # | Critère | Où l'observer | État |
|---|---|---|---|
| 1 | Un jeu étiqueté commité d'au moins 15 exemples documente comment et par qui les étiquettes ont été produites. | — | À faire (T155, #218) |
| 2 | Une commande reproductible calcule une métrique adaptée, lancée par l'évaluateur. | — | À faire (T156, #233) |
| 3 | La mesure tourne sur l'implémentation déterministe comme témoin stable. | — | À faire (T156) |
| 4 | Au moins deux mesures datées montrent une évolution et identifient le modèle. | — | À faire (T156) |
| 5 | La doc relie besoin, implémentation, métrique et limites, faiblesses du jeu comprises. | — | À faire (T157, #235) |

## Tenir ce document à jour

Chaque ticket qui rend un critère observable met à jour sa ligne dans la même PR : l'endroit exact (route, commande, fichier, test) et l'état. Ce document est rassemblé une dernière fois avant le rendu final (T185, #236).
