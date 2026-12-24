# MLBB Live Draft Coach v5 (Full Pagination Fix)

Fixes the 20-hero limit when syncing from `mobilelegends.com/rank` and `mlbb.gg`:
- Replays the captured `mobilelegends.com/rank` POST request with `pageSize: 200` (plus a `pageIndex` pagination loop and auto-scroll fallback if the API enforces smaller pages).
- Scrolls and clicks `Load more` / `Show more` / `Next` on each `mlbb.gg` pro-mode lane page to capture heroes beyond the first rendered page.
- Zero hardcoded hero stats and no MLBBDex fallback.

## Deploy (GitHub + Render)
1. Unzip `mlbb-draft-coach-v5.zip`.
2. Replace `server.js` (or all files) in your GitHub repo.
3. Commit and push so Render redeploys.
4. Visit `/api/meta?refresh=true` to verify `sources.officialCount` and `sources.mlbbggProTotal`.
