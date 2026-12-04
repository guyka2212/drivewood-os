# drivewood-api

Account server for Drivewood Link, backed by Turso. See `../TURSO_PLAN.md` for why it exists.

## Run locally

```
npm install
npm test          # 21 end-to-end tests against a temporary database file
npm run dev       # http://localhost:8787, database ./local.db, confirmation links printed
```

## Environment variables (set them in Vercel, never in the repo)

| Name | What |
|---|---|
| `TURSO_DATABASE_URL` | `libsql://drivewood-<you>.turso.io` |
| `TURSO_AUTH_TOKEN` | database token from Turso |
| `JWT_SECRET` | long random string, at least 32 characters |
| `PUBLIC_URL` | the server's public address, used in confirmation links |
| `RESEND_API_KEY`, `MAIL_FROM` | for confirmation emails |

The schema is created automatically on the first request.

## Endpoints

`POST /v1/signup`, `GET /v1/confirm?t=`, `POST /v1/login`, `POST /v1/refresh`, `POST /v1/logout`,
`GET /v1/me`, `GET /v1/profile`, `POST /v1/accept-legal`, `GET /v1/legal-versions`,
`GET|POST /v1/devices`, `PATCH|DELETE /v1/devices/:id`, `GET|POST|DELETE /v1/transfers`,
`GET /v1/export`, `DELETE /v1/account`, `GET /v1/health`.
