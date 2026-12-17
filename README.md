# Ludovico

Side by side review of game translations stored in a GitHub repository. First project: the Brazilian Portuguese translation of Fallout 2.

- Pick a file, see each original line (read-only) next to its translation (editable), with live checks: length (warns past +10% and at least 5 extra characters, stronger flag past +30%), format codes like `%s`, braces in `.msg`, and characters the game encoding (cp1252) cannot store.
- **Mark as reviewed** keeps the file in your open review session. Nothing is written to GitHub yet.
- **End review** rebuilds every marked file using the file in `original/` as the template (header, comments, ids, sound fields, line order, CRLF and cp1252 stay exactly as in the original; unchanged lines keep their bytes), commits them all on a new `review/<login>/<date>` branch and opens one pull request.
- You merge on GitHub. A file counts as reviewed only once its pull request is merged.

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
- Review state lives in Postgres (two tables). Content stays in git.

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

With `LOCAL_CONTENT_REPO`, a local git repo stands in for GitHub: End review creates a branch there, and `git merge` of that branch counts as merging the pull request.

## Setting up GitHub

1. Create the content repo (public) and push the seeded folder to it.
2. Create a GitHub App under Settings > Developer settings > GitHub Apps:
   - Homepage URL: the app's URL. Callback URL: `https://<your app>/auth/callback`.
   - Webhook: turn off ("Active" unchecked).
   - Repository permissions: Contents read and write, Pull requests read and write.
   - Where can it be installed: only on this account.
3. On the app page: note the App ID and Client ID, generate a client secret and a private key.
4. Install the app on the content repo only. The installation id is the number at the end of the installation's settings URL.

A fine-grained personal access token (`GITHUB_TOKEN`) with the same two permissions on that one repo also works for writes, but sign-in still needs the app's (or an OAuth app's) client id and secret.

## Hosting for free: Render + Neon

1. Create a free Postgres database on [Neon](https://neon.tech) and copy its connection string.
2. On [Render](https://render.com), create a Blueprint from this repo (`render.yaml`) and fill in the secrets it asks for (`DATABASE_URL`, the GitHub App values, `CONTENT_REPO`).
3. Set the GitHub App's callback URL to `https://<service>.onrender.com/auth/callback`.

The free web service sleeps after a period without traffic and takes a little while to wake up on the next visit. Nothing is lost while it sleeps: review sessions are in Neon and merges are picked up on the next start.
