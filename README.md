# MLBB Live Draft Coach v22

Changes from v21:
- **Best vs Enemy comp (final pick guide):** once the enemy has a pick, a second comp is optimized for matchup odds against them. Team core heroes are not forced; each is kept unless another hero is at least `CORE_EDGE` (1.0) odds points better. Pick recommendations follow this comp.
- **Goal Comp stays** as the team plan, shown underneath for reference. `Keep` / `Upgrade` apply to it only.
- Team pool still applies when `Team pool: On`.

## Previous release (v21)

Key upgrades from v20:
- **Meta-First Trifecta Scoring (`TRIPLE` = Meta + Counter + Nuance):** Restored strong meta priority (`0.90x` on reactive pick turns instead of `0.24x`, `1.15x` on blind turns) with updated `TIER_BASE` (`SS: 50`, `S+: 42`, `S: 34`, `A: 20`, `B: -6`, `C: -22`, `D: -40`) and stricter off-meta scaling (`TIER_COUNTER_MULT` drops `B: 0.58`, `C: 0.36`, `D: 0.18`).
- **Balanced Counter & Nuance Caps:** Direct 1v1 counters are capped at `52` (scaled by tier), whole-comp nuance counters are scaled (`0.52x`) and capped at `34` (scaled by tier), so specialist nuance checks upgrade strong meta picks instead of burying them under B/C-tier heroes.
- **Trifecta Bonus & Visual `M / C / N` Indicators:** Picks that simultaneously hit **Meta + Direct Counter + Comp Nuance** receive a **+22 Trifecta bonus** (`+12` for high-presence A-tier) and a gold/teal **`TRIPLE`** badge, plus **`M` / `C` / `N`** mini-pills on every recommendation card and detail row.
- **Meta-First Surface Order & Bans:** On reactive pick turns, `#1` is always the true highest-scoring pick, followed by the best **Trifecta (`M+C+N`)**, **Meta + Counter**, **Meta + Nuance (`META+N`)**, **Goal Comp**, and **Synergy** picks. Ban scoring now restores meta ban-rate priority (`0.75x banScore + 0.65x meta`).
- **Aligned Goal Comp Optimizer & Matchup Odds:** `computeGoalComp()` and `evaluateTeamOdds()` now use the same Meta-First Trifecta weights (meta odds edge widened to `±8%`, nuance capped at `±10%`).
- **Version Label Fix:** Fixed stale `v19` strings in `<title>`, top navbar badge, and `server.js` startup log so the deployed app clearly displays **`v21`**. Preserves `localStorage` live stats key (`mlbb_draft_coach_last_meta_v1`).

## Deploy (GitHub + Render)
1. Unzip `mlbb-draft-coach-v22-deploy.zip`.
2. Replace all 6 root items (`package.json`, `server.js`, `Dockerfile`, `.dockerignore`, `README.md`, and `public/`) in your `mlbb-draft-coach` GitHub repository and commit.
3. Render automatically redeploys using the Docker Web Service config (Region: Singapore, Health Check Path: `/health`).
4. Open the URL and tap **Sync** once to load live stats (confirm top-left shows **v22**).
