# TypeScript

- `strict: true` and `noUncheckedIndexedAccess: true` stay enabled in `tsconfig.json`.
- ESM with `NodeNext`: relative imports end in `.js`.
- No `any`, except to wrap an untyped external value at a boundary, with a comment explaining why.
- Exported functions and middleware have explicit return types or rely on Hono generics for inference. Never widen a type to silence an error: fix the type.
- Before declaring a change done: `npm run typecheck`, `npm run lint`, `npm run format:check`.

---

# Singletons

One file per shared resource in `src/lib/`, instantiated once: `env.ts`, `drizzle.ts` (the only place the postgres client and `db` are created), `logger.ts`. Log through `log()`, never `console.log` elsewhere.

---

# Environment Variables

`process.env` is read only in `src/lib/env.ts`, which exports typed constants and exits at startup when a required variable is missing.

| Variable                  | Required                                                                     |
| ------------------------- | ---------------------------------------------------------------------------- |
| `DATABASE_URL`            | Yes                                                                          |
| `PORT`                    | No (default `8080`)                                                          |
| `PUBLIC_URL`              | No (default `http://localhost:8080/api/v1/auth`)                             |
| `WEB_URL`                 | No (default `http://localhost:8081`)                                         |
| `SMTP_URL`                | No (empty: e-mails are logged, not sent)                                     |
| `MAIL_FROM`               | No (default `AREA <no-reply@area.local>`)                                    |
| `JWT_PRIVATE_KEY_FILE`    | No (empty: ephemeral key, development only)                                  |
| `GOOGLE_CLIENT_ID`        | No, but both Google credentials or none (empty: Google login disabled)       |
| `GOOGLE_CLIENT_SECRET`    | No, but both Google credentials or none                                      |
| `MICROSOFT_CLIENT_ID`     | No, but both Microsoft credentials or none (empty: Microsoft login disabled) |
| `MICROSOFT_CLIENT_SECRET` | No, but both Microsoft credentials or none                                   |
| `OIDC_REDIRECT_URIS`      | No (default `${WEB_URL}/auth/callback,area://auth/callback`)                 |

Add every new variable to `env.ts`, to `.env.example` and to this table. Never hardcode secrets, never commit `.env`.
