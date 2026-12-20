# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Ludovico: a translation review app (Node + Express API, React + Vite web app) for game text files stored in a separate content git repo with `original/` and `translated/` trees. First use is the Fallout 2 pt-BR translation (`.msg` dialog/game files, `.txt` cutscene subtitles). A reviewer edits translations side by side, marks files as reviewed, and **End review** turns the open session into one branch `review/<login>/<stamp>` plus one pull request. A file counts as reviewed only after that PR is merged.

## Commands

Node >= 22.18 is required (`.nvmrc` pins 24; `.npmrc` has `engine-strict`). There is no compile step for the server: Node runs the `.ts` files directly via type stripping.

```bash
npm install
cp .env.example .env     # for local work set LOCAL_CONTENT_REPO and DEV_LOGIN (DB_* optional)
npm run build            # vite build of web/ into dist/ (served by the API server)
npm run dev              # API + built app on :3000, node --watch, loads .env
npm run dev:web          # optional Vite dev server on :5173, proxies /api and /auth to :3000
npm test                 # node --test "test/**/*.test.ts" (review-flow starts a throwaway MySQL)
npm run typecheck        # tsc --noEmit (the only type check; Node itself does not type check)
```

Single test file / single test:

```bash
node --test test/formats.test.ts
node --test --test-name-pattern="rebuilds .msg" test/formats.test.ts
```

`test/corpus.test.ts` is skipped unless `LUDOVICO_CORPUS=/path/to/content-repo` points at a folder with real `original/` and `translated/`; it checks every real file pairs and rebuilds byte for byte.

`npm run seed-content -- <fallout2_ptbr dir> <new repo dir>` builds the content repo layout from the Python translator's folders (and adds a `.gitattributes` that disables line-ending conversion).

## TypeScript constraints (Node type stripping)

- Relative imports must include the `.ts`/`.tsx` extension (`allowImportingTsExtensions`).
- `erasableSyntaxOnly` is on: no enums, namespaces, or constructor parameter properties. Classes declare fields and assign them in the constructor body.
- `verbatimModuleSyntax`: type-only imports must use `import type` / `type` modifiers.

## Architecture

```
shared/   format parsers, cp1252 codec, line checks; imported by both server and web
server/   Express app, GitHub OAuth sign-in, review workflow, repo backends
web/      React SPA (hand-rolled pushState router in web/src/router.ts, no router lib)
test/     node:test suites; review-flow.test.ts drives the full HTTP API against a temp local git repo
```

### Byte-exact round trip is the core invariant

Game files are **cp1252 with CRLF**. Never read or write them as UTF-8.

- `shared/codec.ts` is a lossless cp1252 codec (undefined bytes 0x81/0x8D/0x8F/0x90/0x9D map to C1 code points so decode/encode always round trips).
- `shared/formats.ts` parsers record the `start`/`end` offset of each entry's text span. `rebuild()` copies the **original** file as a template and swaps only those spans, so headers, comments, ids, sound fields, blank lines and line endings stay identical.
- Lines are paired **by position, not by id** (game files reuse ids like `{000}`). `pairEntries` refuses a file whose entry count, ids or sound fields differ between original and translation (HTTP 422).
- `.msg` text may contain internal line breaks; reviewers see them joined (`normalizeMsgText`). `.txt` files are either numbered `N:text` (if any line matches) or free text where each non-empty line is an entry.
- At End review (`server/reviews.ts`), unchanged lines reuse their exact raw bytes from `translated/` so the PR diff only shows edits, and the rebuilt file is re-parsed and compared before anything is committed.

### Checks

`shared/checks.ts` `checkLine()` runs live in the browser and again on the server in `Reviews.mark()`. `error` severity (unencodable cp1252 chars, `{}` in `.msg`, line breaks in `.txt`, format codes like `%s` not matching) blocks marking; `warning` (length >10% and >=5 extra visible chars, stronger flag >30%, `[ ]` count, empty) only flags. Length uses `visibleLength` (whitespace runs count as one).

### Review state

- MySQL via `mysql2` with four tables (`review_sessions`, `session_files`, `users`, `credits`), schema created on startup in `server/db.ts` (`create table if not exists`, no migration tool). Connection from `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, plus `DB_SSL=true` for TLS hosts (without it the pool sets `allowPublicKeyRetrieval`, which mysql2 now refuses by default and `caching_sha2_password` needs over plain connections, as on the GoDaddy platform); required when `NODE_ENV=production`. Without `DB_HOST` (dev) and in `test/review-flow.test.ts`, `startEphemeralMysql()` runs a throwaway server via the `mysql-memory-server` dev dependency (installed mysqld, else downloaded from cdn.mysql.com).
- SQL uses `?` placeholders. `Db.query` returns rows, `Db.execute` returns `insertId`/`affectedRows` (MySQL has no `returning`). Keep SQL portable to MariaDB, which many shared hosts run: upserts use `on duplicate key update ... values(col)` rather than the 8.0.19+ row alias, and `json` columns are parsed in the pool's `typeCast` because MariaDB stores them as longtext. Connections run in UTC (`timezone: "Z"` and `set time_zone = '+00:00'`). Aggregates are wrapped in `cast(... as signed)` so mysql2 returns numbers, not decimal strings.
- Session status: `open` (one per login, enforced by a unique key on the generated column `open_login`, which is the login while open and NULL otherwise, since MySQL has no partial indexes) -> `submitted` (PR opened) -> `merged` | `closed`. File states shown in the UI derive from this: `marked`, `pending`, `reviewed`, `unreviewed`.
- No webhooks: `Reviews.sync()` polls PR state on startup, hourly, and from `/api/stats` at most once a minute (the free host sleeps).
- Content itself is never stored in the DB except the reviewer's edited `texts` for marked files.

### CREDITS.TXT

`server/credits.ts`. Any `credits.txt` (any folder, any case) is left out of `listFiles` and refused by `loadPair` (400): it is names, and the translation adds an `@Tradução (pt-br)` block, so it never pairs. Instead `Reviews.sync()` queues every merged session in the `credits` table and `creditReviewers()` adds the reviewer's `users.name` (login if no row; `g_<id>` users without a usable name are skipped) through `creditName()` (publicName, cp1252-only, never an `@`) to the `@Revisão (pt-br)` section of `translated/.../CREDITS.TXT`, creating it right after the `@Tradução (pt-br)` block. It inserts whole lines only, skips names already in the section (case and accents ignored), and commits once straight onto the default branch with `RepoBackend.commitToDefaultBranch` (fast-forward only; retried if the branch moved). `credited_at` is set afterwards, so a name removed by hand does not return. Failures are logged and retried on the next sync.

### Repo backends (`server/repo/`)

`RepoBackend` interface with two implementations selected in `server/config.ts`:
- `GitHubRepo`: Octokit with a GitHub App installation (or `GITHUB_TOKEN`). Writes go through the Git Data API as base64 blobs so encoding survives. Trees and blobs are cached by sha.
- `LocalGitRepo` (`LOCAL_CONTENT_REPO`): a local git repo for dev and tests. A "PR" is a branch recorded in `.git/ludovico-pulls.json`; it counts as merged once you `git merge` the branch into the default branch, closed if the branch is deleted.

### Auth

`server/private-key.ts` `normalizePrivateKey()` repairs `GITHUB_APP_PRIVATE_KEY` as pasted into secrets panels (literal `\n`, lost or space-joined line breaks, quotes, base64 of the whole .pem, bare base64 body, PKCS#1 or PKCS#8) and hands Octokit a PKCS#8 PEM; `loadConfig` calls it so a bad key fails at startup. Errors must never include key material.

`server/auth.ts` has three ways in, one per role (`Role` in `server/users.ts`):
- **Overseer**: GitHub OAuth web flow, only `ALLOWED_LOGINS`; callback `publicOrigin()` + `/auth/callback`. `publicOrigin` is `BASE_URL` if set, else the request's host and scheme (X-Forwarded-* via `trust proxy`, https forced in production for non-localhost) because PaaS proxies like GoDaddy Airo run the app on an internal port. `DEV_LOGIN` signs in as an Overseer without GitHub (refused when `NODE_ENV=production`).
- **Contributor**: Google OpenID Connect code flow with PKCE and nonce (`/auth/google`, `/auth/google/callback`, scopes `openid email profile`). The ID token comes straight from Google's token endpoint over TLS, so its claims are checked (iss, aud, exp, nonce, `email_verified`) without a signature check. Tests replace `fetch` for `GOOGLE_TOKEN_URL` only.
- **Wanderer**: `POST /auth/guest` when `GUEST_MODE=on`; a cookie with login `wanderer`, no DB row. Read-only routes only; drafts live in `localStorage` (`web/src/drafts.ts`).

Provider tokens are used once and dropped. The session is an HMAC-signed cookie with login, name, noreply email, role and provider; cookies without a role are rejected (sign in again). Write routes go through `requireMember` (not a Wanderer, Contributors not `banned`, cached 60 s). `users.login` is the key in `review_sessions.login` and branch names: the GitHub login, or `g_<id>` for Google users (`_` cannot occur in GitHub logins). Contributors get `config.limits` (open PRs, files per PR) in `Reviews.mark`/`endReview`, their PR title is "Suggestion by <publicName>", and their commit email is `<login>@COMMIT_EMAIL_DOMAIN`. `server/rate-limit.ts` is an in-memory per-IP limit on `/auth` and `/api`. `/privacy` (`server/privacy.ts`) is the page Google's branding setup links to.

### SEO and analytics

`server/seo.ts`: only `/` (sign-in page) and `/privacy` are public. The SPA fallback in `server/app.ts` serves `dist/index.html` through `renderIndex()`, which adds canonical, Open Graph and Twitter tags (image `web/public/og-image.png`, 1200x630) on public paths and `noindex` (meta and `X-Robots-Tag`) everywhere else, `/api` and `/auth` included. `/robots.txt` and `/sitemap.xml` are generated from `publicOrigin()`, so set `BASE_URL` in production. `GA_MEASUREMENT_ID` (G-...) adds `<meta name="ga-measurement-id">`; `web/src/analytics.ts` loads gtag.js only after the visitor allows it on `ConsentBanner` (choice in `localStorage` key `ludovico.analytics`, which `/privacy` can clear). Without the variable there is no banner and no analytics text on `/privacy`.

### API

Routes in `server/app.ts`; everything under `/api` except `/api/me` and `/api/downloads` requires a session. `/api/downloads` (`server/downloads.ts`) sums GitHub's per-asset `download_count` for the `.zip`/`.exe` files of the content repo's releases (published by its release workflow), cached 15 minutes; it returns null with a local content repo. `latest.file` is the newest release's zip as a direct link (GitHub's fixed `releases/latest/download/<name>`, or the tagged link for a prerelease), and the signed-out sign-in page in `web/src/main.tsx` shows it as a download button so visitors can get the translation without signing in. File paths are relative to `original/`/`translated/` and passed as the URL tail (`/api/file/dialog/ACBrahmn.msg`). In production the server also serves `dist/` with an SPA fallback, so run `npm run build` before `npm run dev` if you want the UI on :3000.

## Deployment

`render.yaml` is a Render blueprint (free web service, `npm ci --include=dev && npm run build`, then `npm start`; health check `/api/me`). MySQL is external (the hosting plan's MySQL, or TiDB Cloud Starter for $0) and set through the `DB_*` variables. GitHub App setup steps are in README.md.
