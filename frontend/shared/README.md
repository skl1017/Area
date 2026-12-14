# `@area/shared` : code commun aux clients

Paquet du workspace npm `frontend/`, utilisé par le client web et, une fois branché, par le client mobile (ADR 0010). Il est importé en source TypeScript : pas de build, Vite et Metro le transpilent.

| Import                                                        | Contenu                                                                                                     |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `@area/shared/api/generated/<service>`                        | Types générés depuis `doc/api/v0` (`npm run generate`)                                                      |
| `@area/shared/api/problem`                                    | `ApiError`, `send`, `errorKey`, `invalidFields` : erreurs `problem+json` (RFC 9457)                         |
| `@area/shared/validation/auth`                                | Schémas zod des formulaires de login et d'inscription                                                       |
| `@area/shared/i18n/{fr,en}.json` et `@area/shared/i18n/merge` | Textes communs (`errors.*`, `auth.fields.*`), fusionnés avec ceux de chaque client                          |
| `@area/shared/session`                                        | `createSession(store, refresh)` : jetons, refresh unique et rotation, avec le stockage fourni par le client |

## Règle

**Ni React, ni DOM, ni module natif.** Seulement du TypeScript qui tourne aussi bien dans un navigateur que dans React Native. Les composants, les écrans, le routage, le style et l'initialisation d'i18next restent dans chaque client. Seule dépendance : `zod`.

## Scripts

```sh
cd frontend && npm ci
npm run generate -w @area/shared    # aussi lancé par les clients avant dev, build, test et typecheck
npm run typecheck -w @area/shared
```
