# MLBB Live Draft Coach v9 (mlbb.gg Only — Pro 65% / Mythic Rank 35%)

Changes from v8:
- **Removed `mobilelegends.com/rank`** completely. All live stats now come strictly from `mlbb.gg`.
- **Added all 5 Mythic Rank lane URLs** (`mode=rank&rank_filter=Mythic`) alongside the 5 Pro lane URLs (`mode=pro`).
- **65/35 Weighted Blend:** `0.65 * mlbb.gg Pro + 0.35 * mlbb.gg Mythic Rank` for `winRate`, `pickRate`, and `banRate` (falls back to whichever mode has data if a hero only appears in one).
- **Tier Priority:** Uses Pro tier first, then Mythic Rank tier if a hero has no Pro tier.
- **Full-Roster Sync Fixes (why only 109 synced before):**
  - Adding Mythic Rank picks up heroes missing from Pro mode.
  - Increased scroll/pagination loop from 2 to 6 iterations per lane.
  - Normalized hero name matching (`&` -> `and`, strips spaces/hyphens/dots/apostrophes) in both backend and frontend.
  - Top bar now displays `Live 65/35: X/134 heroes (Pro Y • Mythic Z)` and logs any unmatched hero names to the browser console.
