# Spike : OpenAPI 3.1 générée depuis Go et clients générés (#32)

## Question

Peut-on générer depuis le code Go une description OpenAPI 3.1 fidèle, avec des erreurs RFC 9457, en tirer des clients TypeScript et Kotlin, et écrire le test qui échoue quand le code et la spec divergent ?

## Résultat : oui, avec 3 pièges ✅

**Temps passé : ~45 min** (avec Claude).

- **huma v2** génère la spec 3.1 depuis les types Go et sert `/openapi.json` ainsi qu'une UI sur `/docs`. Les erreurs sont en `application/problem+json` (RFC 9457) sans code supplémentaire. Les contraintes des tags (`minLength`, `pattern`, `enum`) sont validées automatiquement en 422.
- **Test de contrat** (`contract_test.go`) : chaque réponse réelle est validée contre la spec avec kin-openapi. kin-openapi ne lit que la 3.0, mais huma fournit la conversion (`Downgrade()`).
- **Clients générés** : TypeScript avec `openapi-typescript`, Kotlin Multiplatform avec `openapi-generator`.

## Rejouer

```sh
docker run --rm -v "$PWD":/src -w /src golang:1.26 go test -v ./...      # écrit aussi openapi.json
npx openapi-typescript openapi.json -o clients/ts/schema.d.ts
docker run --rm -v "$PWD":/src -w /src openapitools/openapi-generator-cli:v7.17.0 generate \
  -i openapi.json -g kotlin --library multiplatform -o clients/kotlin \
  --additional-properties=packageName=area.client,dateLibrary=kotlinx-datetime
```

## Ce qui a été pénible

1. **La validation seule ne détecte pas un code non documenté.** huma ajoute une réponse `default` à chaque opération : un 409 jamais déclaré passait le test. Il faut vérifier en plus que chaque code renvoyé est listé explicitement. Avec cet ajout, le test échoue bien (vérifié en introduisant un 409).
2. **Les tableaux Go deviennent nullables** (`["array", "null"]`) : les clients reçoivent `List<Node>?` en Kotlin et `Node[] | null` en TypeScript. Il faut désactiver ce comportement dans huma, ou initialiser les slices.
3. **Un champ `readOnly` reste obligatoire dans le modèle Kotlin** : le client Kotlin exige un `id` à la création. Il faut des types séparés pour l'entrée et la sortie.

Aussi :
- **huma v2.41 exige Go 1.26** (gin exigeait déjà 1.25) : il faut fixer une version de Go pour tout le monorepo.
- **openapi-generator signale que la 3.1 est en bêta** et exige `dateLibrary=kotlinx-datetime` en multiplateforme. Il génère 25 fichiers.
- **huma ajoute un champ `$schema`** dans chaque réponse, qui se retrouve dans les modèles clients.

## Conséquence pour le projet

L'exigence du sujet (« a test fails when the implementation and the description disagree ») est atteignable en Go. Mais le test doit vérifier les codes HTTP explicitement, et les conventions (types d'entrée et de sortie séparés, slices non nulles) doivent être posées avant d'écrire les premiers endpoints.
