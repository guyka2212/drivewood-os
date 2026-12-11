# Plan: Drivewood Link from Supabase to Turso

Status: steps 1 and 2 of "Order of work" are done and tested locally (server, desktop and Android clients).
Still to do: accounts and keys, deploy, then put the server address in `DEFAULT_API_URL`
(`link/desktop/drivewood_link/config.py`) and `drivewoodApi` (`link/android/gradle.properties`), rebuild
`link/drivewood-link-desktop.tar.gz` and the APK, update the privacy policy, release.

## Why a server is needed

Supabase gives Link three things today: accounts (Supabase Auth), a database, and
row-level security that keeps every user inside their own rows. Turso is only the
database. Its access token opens the whole database, so it can never ship inside the
desktop or Android app. A small API of our own sits between the apps and Turso, holds
the token, does the accounts and checks ownership on every request.

```
Link desktop / Link Android  ──HTTPS──▶  drivewood-api (Vercel)  ──▶  Turso (libSQL)
                                              │
                                              └──▶  email provider (confirmation mails)
```

Peer-to-peer transfers stay exactly as they are (LAN, pinned certificates). Only the
account server changes.

## What exists today (Supabase project "DriveWood", Tokyo)

| Piece | What it does |
|---|---|
| `profiles` | username, accepted terms/privacy versions; created by a trigger on sign-up, which refuses sign-up without accepted legal + age |
| `devices` | id, owner, name, kind, cert_sha256, lan_addr, last_seen |
| `transfers` | history; owner, from/to device (must be the owner's own devices), kind, name, size, ok; pruned to 90 days on insert |
| `accept_legal(terms, privacy)` | re-accept after a legal version bump |
| `delete_my_account()` | deletes the user and, by cascade, everything else |
| `/auth/v1/user` | used by a device to check who owns a token sent by a connecting peer |

Data to move: 1 account, 2 devices, 0 transfers. Not worth a migration script:
after the switch, sign up again on Turso.

## 1. The server (`server/` in this repo, deployed to Vercel)

TypeScript, Vercel Functions, `@libsql/client`. No other heavy dependencies.

Endpoints (all JSON; everything except sign-up/sign-in/refresh/confirm needs
`Authorization: Bearer <access token>`):

| Method + path | Replaces |
|---|---|
| `POST /v1/signup` {email, password, username, age_confirmed, accepted_legal, terms_version, privacy_version} | `/auth/v1/signup` + `handle_new_user` |
| `GET /v1/confirm?t=…` (link in the email) | Supabase email confirmation |
| `POST /v1/login` {email, password} | `token?grant_type=password` |
| `POST /v1/refresh` {refresh_token} | `token?grant_type=refresh_token` |
| `POST /v1/logout` | `/auth/v1/logout` |
| `GET /v1/me` → {id} | `/auth/v1/user` (peer token check) |
| `GET /v1/profile`, `POST /v1/accept-legal` | `profiles` read, `accept_legal` |
| `GET/POST /v1/devices`, `PATCH/DELETE /v1/devices/:id` | `devices` REST |
| `GET/POST/DELETE /v1/transfers` | `transfers` REST |
| `GET /v1/export` | the "download my data" button |
| `DELETE /v1/account` | `delete_my_account` |

Rules the server enforces (what RLS did): every query is `WHERE owner = <user from token>`;
transfer rows may only name the user's own devices; 90-day prune on insert.

Accounts:
- Passwords: scrypt from Node's built-in `crypto` (salted, constant-time compare).
- Access token: signed JWT, 1 hour, secret in `JWT_SECRET`. Refresh token: random,
  stored hashed in `sessions`, replaced on every refresh, deleted on logout.
- Email must be confirmed before sign-in works, same as now.
- Rate limits on signup/login/refresh per IP and per email (stored in Turso).
- Same response shape as Supabase where cheap (`access_token`, `refresh_token`,
  `expires_in`, `user.id`) so the app changes stay small.

## 2. Turso schema

```sql
create table users (id text primary key, email text unique not null collate nocase,
  pass_hash text not null, confirmed_at text, created_at text default (datetime('now')));
create table sessions (id text primary key, user_id text not null references users on delete cascade,
  refresh_hash text not null, expires_at text not null);
create table email_tokens (hash text primary key, user_id text not null references users on delete cascade,
  expires_at text not null);
create table profiles (id text primary key references users on delete cascade, username text not null,
  terms_version text, privacy_version text, accepted_at text, created_at text default (datetime('now')));
create table devices (id text primary key, owner text not null references users on delete cascade,
  name text, kind text, cert_sha256 text, lan_addr text,
  last_seen text default (datetime('now')), created_at text default (datetime('now')));
create table transfers (id integer primary key, owner text not null references users on delete cascade,
  from_device text, to_device text, kind text, name text, size integer, ok integer default 1,
  created_at text default (datetime('now')));
create table rate_limits (key text primary key, count integer, window_start text);
create index devices_owner on devices(owner);
create index transfers_owner on transfers(owner, created_at);
```

`PRAGMA foreign_keys = ON` per connection so deleting a user removes everything.

## 3. App changes

- Desktop: `link/desktop/drivewood_link/supa.py` → `api.py` (same class shape:
  `sign_up`, `sign_in`, `sign_out`, `token`, `verify_token`, plus small methods
  `devices()`, `save_device()`, `transfers()`…). Update the calls in `core.py` and `ui.py`.
- Android: `Supa.kt` → `Api.kt` the same way; update `LinkService.kt` and `MainActivity.kt`.
- `config.py` / `Config`: one `API_URL`; can be overridden with `DRIVEWOOD_API` for testing.
- Old saved Supabase sessions are dropped; the app shows the sign-in screen once.

## 4. Legal

`PRIVACY.md` (3 copies) names Supabase and Tokyo. Rewrite to Turso + Vercel + the email
provider and their regions, bump `PRIVACY_VERSION` to 1.1 so users re-accept.

## 5. Release and switch-over

1. Build and test the server locally against a local libSQL file, with the desktop app
   pointed at it via `DRIVEWOOD_API`.
2. Deploy the server; smoke test sign-up → confirm → device → transfer → export → delete.
3. Drivewood 1.2.0 (desktop Link) + new Link APK in the same release.
4. Keep the Supabase project running for a few weeks so older Link versions keep working,
   then pause it.

## What you need to do (I can't, these are your accounts and keys)

1. Create a Turso account and a database called `drivewood`. Choose a region near your users.
2. Pick the email provider for confirmation emails (Resend's free plan is the simplest; it needs
   a domain you own for a real "from" address).
3. On Vercel, create the project for `server/` and put these in its Environment Variables
   yourself (never in chat or in the repo): `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`,
   `JWT_SECRET` (a long random string), the email provider's API key.

Costs: Turso, Vercel and Resend all have free plans that cover this size. Vercel's free
Hobby plan is for non-commercial projects.

## Order of work

1. Server + schema + local tests (I can do this now, no accounts needed).
2. Desktop and Android clients against the local server.
3. You create the accounts and set the env vars; I deploy and test live.
4. Privacy text, release 1.2.0 + APK (after your OK on the notes).
5. Pause Supabase later.
