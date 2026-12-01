# Spike : contrat `Node<T,U>` et registre en Go (#31)

## Question

Le contrat `Node<T,U>` du canvas tient-il en Go ? Les génériques Go n'acceptent pas de paramètres de type sur les méthodes : peut-on garder un registre de nodes aux types différents, générer le catalogue depuis le code, déclarer des sorties par instance (AI-NODE) et passer des fichiers entre nodes (AI-MULTIMODAL) ?

## Résultat : oui ✅

**Temps passé : ~30 min** (avec Claude).

- **Nodes typés, registre non typé.** Chaque node implémente `Node[T, U]` avec des structs Go. `nodes.Register[T, U](r, factory)` l'enveloppe dans un adaptateur qui parle JSON (`Erased`). Le registre ne stocke que des `Erased` : c'est l'effacement de type, et il ne coûte rien puisque le Worker reçoit de toute façon du JSON depuis RabbitMQ.
- **Inputs et outputs déclarés par des tags** : `json:"content" area:"required,templatable,label=discord.content"`. La réflexion en tire le catalogue, sans seconde liste.
- **Catalogue généré** : `registry.ToCatalog()` avec `schemaVersion`, `catalogHash` et `requires` (service + scopes OAuth2).
- **Sorties par instance** : une node qui implémente `OutputsFor(config T) []Field` publie des clés qui dépendent de sa configuration (`ai.extract` avec `fields: ["customer", "priority"]`). Le catalogue la marque `dynamicOutputs`.
- **Fichiers entre nodes** : le type `nodes.File` (`ref`, `mimeType`, `size`) apparaît comme `"type": "file"` dans le catalogue. Une node le reçoit et refuse un format non supporté avec une `NodeError` non retryable.

## Rejouer

```sh
docker run --rm -v "$PWD":/src -w /src golang:1.25 go test -v ./...
```

## Ce qui a été pénible

- **Enregistrement verbeux** : Go ne déduit pas `T` et `U` d'une struct, il faut écrire le type de la factory (`func(nodes.Context) nodes.Node[ConditionIn, ConditionOut] { return Condition{} }`). C'est une ligne par node, acceptable.
- **Tags non vérifiés à la compilation** : une faute dans `area:"requird"` passe en silence. Il faut un test qui valide les tags de chaque node enregistrée.
- **Triggers enregistrés à part** (`RegisterTrigger`), parce que leur signature (`Poll`) diffère de celle des réactions.
- **Non couvert ici** : la cardinalité `many` et le rattachement de chaque sortie à son parent. C'est le travail du moteur, pas du contrat.

## Conséquence pour le projet

Le contrat du canvas se transpose en Go sans compromis. Il faut prévoir dès le MVP les sorties par instance et le type `File` dans `area-nodes` (T051).
