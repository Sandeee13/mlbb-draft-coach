# MLBB Draft Coach (Ready-to-Deploy Package)

Mobile-friendly, in-game left-vs-right MLBB Draft Coach with a built-in live stats proxy.

## Super Simple Deploy (No Terminal Needed)

1. Unzip this folder.
2. Go to **github.com** -> click **New repository** -> name it `mlbb-draft-coach` -> click **Create repository**.
3. Click **uploading an existing file**, drag all files inside this folder (`package.json`, `server.js`, `Dockerfile`, `.dockerignore`, `README.md`, and the `public` folder) into GitHub, and click **Commit changes**.
4. Go to **render.com** -> sign in with GitHub -> click **New +** -> **Web Service**.
5. Pick your `mlbb-draft-coach` repo -> set Region to **Singapore** -> Runtime **Docker** -> Instance Type **Free**.
6. Under **Advanced**, set **Health Check Path** to `/health`.
7. Click **Create Web Service**. Wait 3–6 minutes for it to turn **Live**.
8. Open your Render URL on your phone and tap **Add to Home Screen**!

## Endpoints
- `/` — Mobile-friendly MLBB Draft Coach app
- `/api/meta` — Live merged stats (cached 6 hours)
- `/api/meta?refresh=true` — Force a fresh scrape after a new patch
- `/health` — Health check for Render
