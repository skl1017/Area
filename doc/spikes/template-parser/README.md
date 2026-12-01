# Spike : parser de templates partagé entre Worker et workflow-service (#33)

## Question

`workflow-service` valide les références `{{ x.key }}` à l'enregistrement, et le Worker les résout à l'exécution. Les deux doivent appliquer exactement les mêmes règles. Que coûte un `workflow-service` qui n'est pas en Go, et comment éviter que deux implémentations divergent ?

## Résultat

**Temps passé : ~30 min** (avec Claude).

- **Parser strict en Go** (`go/template.go`, 160 lignes) : seule la forme `{{ nodeId.key(.key)* }}` est acceptée. Les expressions, filtres et appels de fonction sont refusés en `SYNTAX`, jamais traités comme du texte. Une valeur qui ressemble à un template n'est jamais réévaluée. Un fuzzing de 20 s n'a trouvé aucun plantage.
- **Jeu de cas partagé** (`testdata/cases.json`, 22 cas) : valeur typée conservée quand le champ est une seule référence, substitution sinon, `MISSING_VALUE` pour un input requis, chaîne vide pour un optionnel, ancêtre et clé déclarée vérifiés à l'enregistrement.
- **Port TypeScript** (`ts/template.ts`, 75 lignes) en ~15 min, qui rejoue le même fichier.
- **Le jeu partagé a trouvé une vraie divergence** : Go écrivait `1000000000000000000000` là où JavaScript écrit `1e+21`. Les deux versions passaient chacune leurs propres tests. La version Go a été alignée.

## Rejouer

```sh
docker run --rm -v "$PWD":/src -w /src/go golang:1.25 go test ./...
docker run --rm -v "$PWD":/src -w /src node:24-alpine node ts/template.ts
```

## Ce qui a été pénible

- **Les divergences portent sur des détails** : format des nombres, clés comme `__proto__`, tableaux dans une chaîne. Personne ne les écrit dans une spec.
- **Node exécute le TypeScript en retirant les types**, ce qui interdit certaines syntaxes (propriétés déclarées dans le constructeur).

## Conséquence pour le projet

- **Option simple** : `workflow-service` en Go, qui importe le package d'`area-nodes`. Une seule implémentation, aucune dérive possible.
- **Si `workflow-service` est dans un autre langage** : un second parser coûte peu (~1 h), mais le jeu de cas partagé doit tourner en CI des deux côtés. Sans lui, la validation à l'enregistrement et l'exécution finiront par diverger.
- C'est un argument à reprendre dans le rapport back-end (#22).
