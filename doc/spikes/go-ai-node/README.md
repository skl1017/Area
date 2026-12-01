# Spike : node IA dans le Worker Go (#35)

## Question

Le node IA (AI-NODE, AI-MULTIMODAL, AI-EVAL) peut-il vivre dans le Worker Go, ou faut-il un service à part en Python, comme l'évoque l'ADR 0005 ?

## Résultat : dans le Worker Go ✅

**Temps passé : ~20 min** (avec Claude).

- **Abstraction `Model`** avec trois implémentations : déterministe (locale, même entrée = même sortie, rien ne sort de la machine), Anthropic et OpenAI, via leurs **SDK Go officiels** (`anthropic-sdk-go`, `openai-go`). La bascule se fait par configuration (`AI_PROVIDER`).
- **`Guarded`** couvre plusieurs critères d'AI-NODE en ~80 lignes :
  - taille max du texte (critère 4) ;
  - quota par utilisateur et par jour (critère 4) ;
  - timeout (critère 4) ;
  - cache des requêtes identiques, sans second appel sortant (critère 5) ;
  - dry run qui renvoie la requête au lieu de l'envoyer (critère 6).

  Chaque limite renvoie un message destiné à l'utilisateur.

## Rejouer

```sh
docker run --rm -v "$PWD":/src -w /src golang:1.26 go test -v ./...
```

## Ce qui n'a pas été testé

- **Aucun appel réel** : pas de clé d'API. Les implémentations Anthropic et OpenAI compilent seulement. Un appel réel reste à faire avant de s'engager sur un fournisseur.
- **L'audio pour AI-MULTIMODAL** : non vérifié ici. Les deux SDK acceptent des images ; pour la transcription audio, il faudra un fournisseur qui la propose. C'est à vérifier dans la décision T106.

## Ce qui a été pénible

- **`go mod tidy` a pris `openai-go` v1** : le SDK a des versions majeures plus récentes avec un autre chemin d'import (`/v2`, `/v3`). Il faut choisir la version volontairement.

## Conséquence pour le projet

Rien ne justifie un service Python : le node IA reste une node ordinaire d'`area-nodes`, exécutée par le Worker. L'implémentation déterministe sert à la fois de témoin pour AI-EVAL et d'implémentation locale pour AI-MULTIMODAL, comme le permet le sujet (« counts once »).
