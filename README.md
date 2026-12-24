# MLBB Live Draft Coach v7 (65% mlbb.gg / 35% Official MLBB Blend)

Changes in v7:
- **65/35 Weighted Blend:** Every hero's `winRate`, `pickRate`, and `banRate` is blended as `0.65 * mlbb.gg + 0.35 * mobilelegends.com/rank` (if only one source has data for a hero, that source's value is used directly).
- **Resilient `mlbb.gg` Parser:** Handles both labeled (`WR`/`BR`/`PR`) and positional percentage columns.
- **Full Diagnostics:** `/api/meta?refresh=true` now includes a `debug` object with HTTP status codes (`officialStatus`, `mlbbggStatuses`), `officialCapturedResponses`, and `officialApiUrl` so you can immediately see if either site is blocking Render.
