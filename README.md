# MLBB Live Draft Coach v15

Changes from v14:
- **Retained Last-Synced Stats (No Auto-Sync on Open):** Opening the website now loads your last synced stats from browser `localStorage` (or the server's persisted `meta-cache.json`) instead of re-scraping `mlbb.gg` every time.
- **Manual Refresh Only:** Stats only refresh when you explicitly click the **Sync** button.
- **Server-Side Disk Cache (`meta-cache.json`):** Server retains the last synced hero stats, counters, and synergies across restarts and serves them on `/api/meta` unless `?refresh=true` is passed.
- **Hardcoded Pro Counters & Synergies:** Keeps all 128 hardcoded Pro counter tiers and 124 hardcoded Pro synergy tiers (`efef.json`) protected from live overwrites.
