# MLBB Live Draft Coach v16

Changes from v15:
- **Meta-First Recommendation Engine:** Reweighted `getRecommendations()` so hero meta strength (Tier `SS`/`S+`/`S`/`A`, Win Rate, Pick/Ban priority, and low-presence penalties) is the primary driver of recommendations.
- **Scaled & Capped Counter/Synergy Bonuses:** Counter, synergy, deny, and roam heuristic bonuses are now smaller, capped, and multiplied by each hero's meta tier multiplier (`SS: 1.15x`, `S+: 1.05x`, `S: 1.0x`, `A: 0.85x`, `B: 0.50x`, `C: 0.25x`, `D: 0.15x`) so out-of-meta heroes no longer jump ahead purely because they are listed as a counter or synergy.
- **Retains v15 Features:** Persistent last-synced stats (`localStorage` + `meta-cache.json`) with no auto-sync on open, plus all hardcoded Pro counters and synergies.
