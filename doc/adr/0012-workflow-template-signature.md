# ADR 0012 : Fichiers de modèle : format versionné et signé en HMAC-SHA256

- **Date** : 2026-12-29
- **Statut** : Proposé
- **Décideurs** : aludnier (proposition), rayan-ouer, Valtyyy, skl1017
- **Ticket** : #111 (T107), story #83 (US26)

## Pourquoi un ADR

ENG-TEMPLATES permet d'exporter un workflow dans un fichier, puis de l'importer sur un autre compte. Une fois exportés, ces fichiers circulent hors de notre contrôle : on ne peut ni les corriger ni les rappeler. Le format et la façon de détecter une modification doivent donc être fixés avant que des utilisateurs en échangent.

## Contexte

- **Critère 4 du barème** : une définition modifiée ou invalide est refusée à l'import, et rien n'est créé. Le ticket T148 (#170) le précise : un octet modifié, un refus.
- **Critère 5** : le format est documenté et versionné, politique des anciennes versions comprise.
- **Le fichier ne contient pas de credentials** : ni `connectionId`, ni input `secret` (T146, #136). Il n'y a donc rien à cacher, mais un contenu à protéger contre la modification.
- **Le même service écrit et relit le fichier** : `workflow-service` (Ruby) exporte et importe. Aucun autre service ni client n'a besoin de vérifier la signature.
- **Chaque environnement a ses propres secrets** (ADR 0009) : la production et le staging ne partagent aucune clé.

## Critères de comparaison

| Critère | Pourquoi il compte ici |
|---|---|
| Détecte une modification volontaire | C'est le critère 4 : quelqu'un qui modifie le fichier peut aussi recalculer un hash |
| Fichier lisible | On doit pouvoir relire un modèle avant de le partager ou de l'importer |
| Gestion des clés | Une clé de plus à générer, stocker et renouveler dans chaque environnement |
| Disponible en Ruby | Pas de dépendance à ajouter à `workflow-service` pour une seule fonction |
| Vérifiable par un tiers | Utile seulement si une autre instance doit accepter nos fichiers |

## Alternatives considérées

| Option | Type | Modification volontaire détectée | Clé | Avantages | Inconvénients |
|---|---|---|---|---|---|
| A. AES-256-GCM | Chiffrement authentifié | Oui | Secrète | Cache aussi le contenu ; déjà utilisé par `connector-service` | Fichier illisible ; réutiliser un nonce casse la sécurité |
| B. RSA-2048 | Signature asymétrique | Oui | Privée + publique | Très répandu ; vérifiable par un tiers | Signature de 256 octets ; choix du padding (PSS ou PKCS#1) ; paire de clés à gérer |
| C. Ed25519 | Signature asymétrique | Oui | Privée + publique | Vérifiable par un tiers ; signature de 64 octets ; déjà utilisé pour nos JWT | Paire de clés à gérer et clé publique à distribuer, sans vérificateur externe aujourd'hui |
| **D. HMAC-SHA256** | Code d'authentification | Oui | Secrète | Une seule clé ; fourni par OpenSSL ; code de 32 octets ; fichier lisible | Seul le détenteur de la clé peut vérifier ; une clé volée permet de signer |

### A. AES-256-GCM (rejeté)

Il détecte les modifications et cache le contenu. Mais toute personne qui importe le modèle le voit ensuite dans le builder : le chiffrement ne protégerait rien, et empêcherait de relire le fichier avant de le partager. Un secret n'a pas à être chiffré dans le fichier, il n'a pas à y être.

### B. RSA-2048 (rejeté)

Mêmes possibilités qu'Ed25519, avec des clés et des signatures plus grandes et plus de paramètres à bien choisir. Rejeté : si l'on passe à une signature asymétrique, ce sera Ed25519.

### C. Ed25519 (rejeté pour l'instant)

C'est la bonne réponse si plusieurs instances d'AREA doivent s'échanger des modèles : chacune publierait sa clé publique. Ce besoin n'existe pas dans le barème. Rejeté pour ce projet, et gardé comme évolution possible par une nouvelle version du format.

### D. HMAC-SHA256 (retenu)

Décrit ci-dessous.

## Décision

**Chaque fichier exporté est signé en HMAC-SHA256 par `workflow-service`, qui vérifie la signature à l'import avant toute autre étape.**

### Format

```json
{
  "format": "area.workflow-template",
  "formatVersion": 1,
  "name": "Critical issue",
  "trigger": { "type": "github.issue_opened", "config": { "repo": "acme/api" } },
  "nodes": [],
  "edges": [],
  "signature": "<64 caractères hexadécimaux>"
}
```

- `signature` est toujours le dernier champ. Le HMAC porte sur **les octets exacts du fichier qui le précèdent**, `format` et `formatVersion` compris. Ce qui suit doit correspondre exactement à la fin attendue du fichier.
- On signe les octets, pas une forme normalisée du JSON : aucune règle de normalisation à définir, et un simple espace ajouté suffit à refuser le fichier.
- L'algorithme est fixé par la version du format. Il n'est jamais lu dans le fichier, pour qu'on ne puisse pas en imposer un plus faible.

### Import

1. Vérifier la signature sur les octets reçus, avec une comparaison en temps constant. Sinon : `422 TEMPLATE_SIGNATURE_INVALID`.
2. Lire le JSON, puis vérifier `format` et `formatVersion`. Version non prise en charge : `422 TEMPLATE_VERSION_UNSUPPORTED`.
3. Appliquer la validation habituelle d'un workflow et lier les connexions de l'importateur (T147, #150).
4. Créer le workflow, désactivé. Un échec à n'importe quelle étape ne crée rien.

**La signature prouve que le fichier vient de ce serveur et n'a pas changé, pas que son contenu est sûr** : n'importe quel utilisateur peut exporter son propre workflow. L'étape 3 reste donc obligatoire.

### Clé

| Élément | Choix |
|---|---|
| Variable | `TEMPLATE_SIGNING_KEY` : 32 octets aléatoires en base64 (`openssl rand -base64 32`) |
| Portée | `workflow-service` seulement, une clé par environnement, distincte de `SECRET_KEY_BASE` |
| En local et en CI | Valeur de développement publique dans Compose |
| Prod et staging | Obligatoire : le déploiement échoue si elle manque, comme `CONNECTOR_ENCRYPTION_KEY` |
| Renouvellement | `TEMPLATE_SIGNING_KEY_PREVIOUS`, facultative : acceptée à l'import, jamais utilisée pour signer |

### Versions du format

- `formatVersion` est un entier. Il augmente dès qu'un fichier de l'ancienne version ne peut plus être relu tel quel : champ ajouté, retiré ou modifié, ou nouvel algorithme.
- L'export écrit toujours la dernière version.
- L'import accepte la version courante et la précédente, convertie avant validation. Une version plus ancienne ou inconnue est refusée avec un message qui invite à exporter de nouveau le modèle.
- La version 1 est signée dès le départ : un fichier sans signature est refusé.

## Conséquences acceptées

**Positives**

- Le critère 4 est démontrable en direct : on change un caractère, l'import est refusé.
- Aucune dépendance ajoutée : HMAC-SHA256 vient d'OpenSSL, déjà fourni avec Ruby.
- Le fichier reste lisible, et on peut vérifier à l'œil qu'il ne contient aucun credential.
- Changer d'algorithme reste possible par une nouvelle `formatVersion`.

**Négatives (assumées)**

- **Un modèle ne s'importe que dans l'environnement qui l'a exporté.** Un fichier du staging est refusé en production. Passer à Ed25519 lèverait cette limite.
- **Aucune retouche à la main n'est possible**, même légitime : reformater le fichier ou y ajouter un retour à la ligne final le rend invalide. Pour modifier un modèle, il faut l'importer, le changer dans le builder et l'exporter de nouveau.
- **Une clé volée permet de fabriquer des fichiers valides.** L'impact reste limité par la validation à l'import, mais il faut alors changer la clé sans garder l'ancienne, ce qui invalide tous les modèles déjà partagés.
- **Une clé perdue** a le même effet : les anciens fichiers ne sont plus importables.
- Le client web doit transmettre le fichier tel quel, sans le décoder puis le réécrire.
- Un secret saisi dans un champ ordinaire (le texte d'un message) reste lisible dans le fichier. La signature n'y change rien : le client web invite à relire avant de partager.
- L'export livré dans la PR #338 n'est pas encore signé : la signature doit y être ajoutée avant que des fichiers circulent.

## Liens

- [ADR 0009](0009-continuous-deployment-dokploy.md) : environnements et secrets de déploiement
- [Exigences additionnelles](../features.md#eng-templates--modèles-partageables) : critères d'ENG-TEMPLATES
- [RFC 2104](https://www.rfc-editor.org/rfc/rfc2104) : HMAC
- [RFC 8032](https://www.rfc-editor.org/rfc/rfc8032) : Ed25519
