# Ludovico

Side by side review of game translations stored in a GitHub repository. First project: the Brazilian Portuguese translation of Fallout 2.

- Pick a file, see each original line (read-only) next to its translation (editable), with live checks: length (warns past +10% and at least 5 extra characters, stronger flag past +30%), format codes like `%s`, braces in `.msg`, and characters the game encoding (cp1252) cannot store.
- **Mark as reviewed** keeps the file in your open review session. Nothing is written to GitHub yet.
- **End review** rebuilds every marked file using the file in `original/` as the template (header, comments, ids, sound fields, line order, CRLF and cp1252 stay exactly as in the original; unchanged lines keep their bytes), commits them all on a new `review/<login>/<date>` branch and opens one pull request.
- You merge on GitHub. A file counts as reviewed only once its pull request is merged.

## Who can do what

| Role | Signs in with | Can |
| --- | --- | --- |
| **Overseer** | GitHub, only logins in `ALLOWED_LOGINS` | Review, End review opens "Review of N files by <login>", merge on GitHub |
| **Contributor** | Google (any verified account) | Review, End review opens "Suggestion by <name>: N files" through the GitHub App. No GitHub account needed. An Overseer merges it, and only then do the files count |
| **Wanderer** | Nothing ("Continue as a Wanderer", `GUEST_MODE=on`) | Read every file and see progress. Edits are kept as drafts in the browser only. Signing in with Google later picks the drafts up |

Limits for Contributors: one open pull request at a time (`CONTRIBUTOR_MAX_OPEN_PRS`, default 1) and up to 30 files per pull request (`CONTRIBUTOR_MAX_FILES`). Every client address is rate limited on sign-in and on saves. A Contributor's display name appears in their pull request (cleaned of @mentions, links and markdown). Their email is stored privately and never published: commits use `<login>@COMMIT_EMAIL_DOMAIN`. To ban someone, set `banned = 1` on their row in the `users` table (it takes effect within a minute, and they can no longer sign in). `/privacy` is the privacy page Google asks for.

## Content repository layout

```
original/dialog/*.msg     English game files
original/game/*.msg
original/cuts/*.txt       cutscene subtitles (numbered "N:text" or free text)
translated/...            same names and folders, translated
```

`scripts/seed-content-repo.ts` builds this repo from the Python translator's folders:

```bash
node scripts/seed-content-repo.ts /box/workspace/fallout2_ptbr ../fallout2-ptbr-translation
```

It also adds a `.gitattributes` that stops git from converting line endings in game files.

## How it works

```
shared/    format parsers (.msg, .txt), cp1252 codec, line checks; used by server and browser
server/    Express API, GitHub sign-in, review sessions, repo backends (GitHub App or local git)
web/       React + Vite app
test/      parser, corpus and end-to-end tests
```

- Lines are paired by position, not by id: several game files reuse the same id for different lines. A file whose ids differ between original and translation is refused.
- Writes go through the GitHub Git Data API as raw blobs, so the encoding survives.
- Merged or closed pull requests are picked up by asking GitHub on startup, every hour and when the dashboard loads (at most once a minute). No webhook is needed, which suits a free host that sleeps.
- Review state lives in MySQL (two tables, created on startup). Content stays in git.

## Development

Requires **Node 22.18 or newer; Node 24 LTS recommended** (`.nvmrc` pins 24). The server runs its TypeScript files directly, which Node only does by default from 22.18, and the Vite build and `--env-file-if-exists` also need a recent Node. On Node 18 you get errors like `does not provide an export named 'styleText'` or `bad option: --env-file-if-exists`.

```bash
nvm install    # reads .nvmrc
nvm use
node -v        # v24.x
```

`.npmrc` sets `engine-strict`, so `npm install` stops with a clear message on an older Node.

```bash
npm install
cp .env.example .env   # set LOCAL_CONTENT_REPO and DEV_LOGIN for a quick start
npm run build          # build the web app into dist/
npm run dev            # API and built app on http://localhost:3000
npm run dev:web        # optional: Vite dev server with hot reload on :5173
npm test               # LUDOVICO_CORPUS=/path/to/content-repo also checks every real file
npm run typecheck
```

Without `DB_HOST`, `npm run dev` and `npm test` start a throwaway MySQL through [mysql-memory-server](https://www.npmjs.com/package/mysql-memory-server): it uses a MySQL installed on your machine, or downloads one from cdn.mysql.com on first use. Review sessions are lost when the dev server stops; point `DB_*` at a real MySQL to keep them.

With `LOCAL_CONTENT_REPO`, a local git repo stands in for GitHub: End review creates a branch there, and `git merge` of that branch counts as merging the pull request.

## Setting up GitHub

1. Create the content repo (public) and push the seeded folder to it.
2. Create a GitHub App under Settings > Developer settings > GitHub Apps:
   - Homepage URL: the app's URL. Callback URL: `https://<your app>/auth/callback`, one per domain the app answers on (up to 10). The app sends `BASE_URL` + `/auth/callback`, or without `BASE_URL` the address the browser used.
   - Webhook: turn off ("Active" unchecked).
   - Repository permissions: Contents read and write, Pull requests read and write.
   - Where can it be installed: only on this account.
3. On the app page: note the App ID and Client ID, generate a client secret and a private key.
   Put the key in `GITHUB_APP_PRIVATE_KEY`. Secrets panels often mangle multi-line values, so the safest form is the whole `.pem` file base64 encoded on one line: `base64 -w0 key.pem` on Linux, `base64 -i key.pem` on macOS. The raw `.pem` also works, with real line breaks, `\n`, or line breaks lost; the server rebuilds the key and stops at startup with a clear message if it still cannot read it.
4. Install the app on the content repo only. The installation id is the number at the end of the installation's settings URL.

A fine-grained personal access token (`GITHUB_TOKEN`) with the same two permissions on that one repo also works for writes, but sign-in still needs the app's (or an OAuth app's) client id and secret.

## Setting up Google sign-in

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project (for example "Ludovico").
2. Open **Google Auth Platform**. Under **Branding**, set the app name, a support email, the home page (`https://<your app>/`), the privacy policy (`https://<your app>/privacy`) and the authorized domain (your top domain, such as `michelmilezzi.com`). Leave the logo empty: a logo makes Google review the branding first.
3. Under **Audience**, choose **External** and **Publish app**. The app asks only for `openid email profile`, which needs no verification.
4. Under **Clients**, create a client of type **Web application**. Authorized JavaScript origin: `https://<your app>`. Authorized redirect URIs: `https://<your app>/auth/google/callback`, plus `http://localhost:3000/auth/google/callback` for development.
5. Put its client id and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Set `BASE_URL` to the public URL so the redirect URI never uses an internal host name.

## Database

The server needs a MySQL database, given as `DB_HOST`, `DB_PORT` (default 3306), `DB_NAME`, `DB_USER` and `DB_PASSWORD`. Set `DB_SSL=true` when the server requires TLS. Leave it unset for a managed MySQL that the host reaches over its own network without TLS (GoDaddy's app platform works this way): the app then lets MySQL 8's default login (`caching_sha2_password`) fetch the server's RSA key and send the password encrypted with it. The tables are created on first start, so an empty database is enough. MySQL 5.7 or newer, MariaDB 10.5 or newer and TiDB all work.

- If your web hosting plan includes MySQL, use it: create a database and a user in the host's panel and copy the values. The database must accept connections from wherever the app runs (same host, or remote MySQL enabled for that address).
- Otherwise, [TiDB Cloud Starter](https://www.pingcap.com/tidb-cloud/) is MySQL compatible and free with no end date (5 GiB, a monthly request quota, no sleeping). It needs `DB_SSL=true`.

## Hosting for free: Render

1. On [Render](https://render.com), create a Blueprint from this repo (`render.yaml`) and fill in the secrets it asks for (the `DB_*` values, the GitHub App values, `CONTENT_REPO`).
2. Set the GitHub App's callback URL to `https://<service>.onrender.com/auth/callback` (or your own domain).

The free web service sleeps after a period without traffic and takes a little while to wake up on the next visit. Nothing is lost while it sleeps: review sessions are in MySQL and merges are picked up on the next start.
