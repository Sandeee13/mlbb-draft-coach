# MLBB Live Draft Coach v4 (Live Stats Only: mlbb.gg + mobilelegends.com/rank)

All hardcoded hero stats (`tier`, `wr`, `prio`, `banScore`) have been removed. The app pulls live hero statistics strictly from:
- Official MLBB Rank Stats (`https://www.mobilelegends.com/rank`)
- MLBB.GG Pro Mode Statistics across all 5 lanes:
  - Roam (`https://mlbb.gg/statistics?lane=Roam&mode=pro`)
  - Exp Lane (`https://mlbb.gg/statistics?lane=Exp+Lane&mode=pro`)
  - Jungle (`https://mlbb.gg/statistics?lane=Jungle&mode=pro`)
  - Mid Lane (`https://mlbb.gg/statistics?lane=Mid+Lane&mode=pro`)
  - Gold Lane (`https://mlbb.gg/statistics?lane=Gold+Lane&mode=pro`)

The MLBBDex fallback has also been removed. If a source is unreachable or returns no data for a hero, those stats display as `—` instead of falling back to hardcoded numbers.

## Deploy (GitHub + Render)
1. Unzip `mlbb-draft-coach-v4.zip`.
2. Replace all files in your GitHub repo (`server.js`, `package.json`, `Dockerfile`, `.dockerignore`, `README.md`, and `public/`).
3. Commit and push—Render will automatically redeploy.

## Endpoints
- `/` — MLBB Live Draft Coach web app
- `/api/meta` — Merged live stats from Official MLBB + all 5 MLBB.GG Pro lane pages (cached 6h)
- `/api/meta?refresh=true` — Force a fresh scrape
- `/health` — Health check endpoint
