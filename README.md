# MLBB Live Draft Coach v2 (Complete 134 Heroes + Pro Mode Scraper)

Clean, mobile-friendly in-game left-vs-right MLBB Draft Coach with a live backend scraper targeting:
- Official MLBB Rank Stats (`https://www.mobilelegends.com/rank`)
- MLBB.GG Pro Mode Statistics across all 5 lanes:
  - Roam (`https://mlbb.gg/statistics?lane=Roam&mode=pro`)
  - Exp Lane (`https://mlbb.gg/statistics?lane=Exp+Lane&mode=pro`)
  - Jungle (`https://mlbb.gg/statistics?lane=Jungle&mode=pro`)
  - Mid Lane (`https://mlbb.gg/statistics?lane=Mid+Lane&mode=pro`)
  - Gold Lane (`https://mlbb.gg/statistics?lane=Gold+Lane&mode=pro`)

## Simple Deploy (GitHub + Render)
1. Unzip this package.
2. Upload all files (`server.js`, `package.json`, `Dockerfile`, `.dockerignore`, `README.md`, and `public/`) to a new GitHub repository.
3. On **render.com**, create a new **Web Service** from that repo:
   - **Region:** Singapore
   - **Runtime:** Docker
   - **Instance Type:** Free (or Starter for extra RAM during Playwright scrapes)
   - **Health Check Path:** `/health`
4. Open the live URL on your phone and tap **Add to Home Screen**.

## Endpoints
- `/` — MLBB Live Draft Coach web app
- `/api/meta` — Merged live stats from Official MLBB + all 5 MLBB.GG Pro lane pages (cached 6h)
- `/api/meta?refresh=true` — Force a fresh scrape
- `/health` — Health check endpoint
