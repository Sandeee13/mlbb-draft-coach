# MLBB Live Draft Coach v20

Key upgrades from v18:
- **Whole-Comp Nuance Counter Engine (`HERO_TACTICS` + `evaluateCompCounters`):** All 134 heroes are tagged with enemy archetype vulnerabilities (close-range, dive backline, dash-reliant, clump setup, sustain/heal, hard CC setters, tanks, projectiles, channels, hyper-carries, attack-speed DPS, shields, summons, immobile backlines) and comp-wide counter tools (zone/knockback, split clump, anti-dive peel, anti-dash, anti-heal, CC cleanse, tank shred, projectile block, channel interrupt, suppress, DPS reflect, anti-shield, anti-summon, backline access). Recommends heroes that counter **both** individual enemies **and** the whole enemy comp (e.g., **Akai** countering 1 hero while zoning/splitting an entire close-range dive/clump comp).
- **Counter-First Weighting (Fixes PRIO Dominance):** Drops pure PRIO/meta weight to `0.24x` as soon as enemies are on the board, sets a sensible `0.72` counter floor so specialist counters (Akai, Diggie, Valir, Baxia, Khufra, Minsitthar, Phoveus, Lolita) aren't buried under SS-tier PRIO heroes, and guarantees Nuance/Compound & Direct Counter picks lead the recommendation strip.
- **Upgraded Dynamic Goal Comp Optimizer (Visible on Both `Draft` & `Coach` Tabs):**
  - Permanently anchored on **My Team (`mySide`)** so it never flips during enemy turns.
  - Uses **bipartite flex-role matching** (`findRoleAssignment`) across all 70 flex-viable heroes (e.g., Akai `Jungle/Roam`, Kalea `Roam/EXP`, Mathilda `Roam/Mid`) with zero duplicate lanes.
  - Optimizes for **highest projected matchup odds** via leverage-first role ordering + **2-pass coordinate-ascent swap optimization** (upgrades unlocked slots whenever a better counter/nuance comp exists).
  - Tracks **Upgrade / Ban-Pivot Diffs** (`UPGRADED` / `PIVOT`) with exact `%` odds gain and **Auto vs. Keep Plan** lock toggle.
  - Transparent **Odds Breakdown** (Base 50% + 1v1 + Comp Nuance + Synergy + Comp Quality + Meta WR - Enemy Risk).
- **All 6 Whole-Comp Analysis Modules (Live in Analytics, Coach & Scoring):**
  1. Engage & Initiation Check
  2. Phase Curve Mapping (Early 0–6m / Mid 6–14m / Late 14m+)
  3. Pickoff vs. Teamfight Identity (+ Win-Condition Conflict warning)
  4. Lane-Priority Forecast (Per-lane early push prio + river rotation advantage)
  5. Flex-Pick Ambiguity (+ early Counter Exposure flags)
  6. Ban Value / Threat Exposure (bans protect open holes in your locked & goal comp)
- **Bug Fix:** Fixed apostrophe escaping bug (`Chang'e`) in tap-to-pick handlers. Preserves `localStorage` live stats key (`mlbb_draft_coach_last_meta_v1`).


## Deploy (GitHub + Render)
1. Unzip `mlbb-draft-coach-v20-deploy.zip`.
2. Upload all 6 root items (`package.json`, `server.js`, `Dockerfile`, `.dockerignore`, `README.md`, and `public/`) to your `mlbb-draft-coach` GitHub repository and commit.
3. On **Render**, deploy as a **Docker** Web Service (Region: **Singapore**, Instance Type: **Free**, Health Check Path: `/health`).
4. Once **Live**, open the URL on your phone, tap **Sync** once to pull and cache live stats, and add to your home screen.
