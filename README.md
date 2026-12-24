# MLBB Live Draft Coach v8 (Screenshot-Matched Parsers + 65/35 Blend)

Fixes based on the actual `mlbb.gg` and `mobilelegends.com/rank` screenshots:
- **`mlbb.gg` HTML Table Parser:** Dynamically reads `<thead>` headers (`RANK | LANE | HERO | TIER | WIN RATE | BAN RATE | PICK RATE | ROLES`) and maps exact columns. Fixed the fallback column order to `[winRate, banRate, pickRate]` (previously swapped ban/pick).
- **`mobilelegends.com/rank` DOM Fallback:** Keeps JSON API interception + pagination, and adds a DOM fallback matching `RANKING | HERO | PICK RATE | WIN RATE | BAN RATE`.
- **65/35 Weighted Blend:** `0.65 * mlbb.gg + 0.35 * official` for `winRate`, `pickRate`, and `banRate`.
- **Extra Debug Info:** `debug.mlbbggMeta` now logs `tableCount` and `pageTitle` per lane (immediately reveals Cloudflare/challenge pages if blocked).
