# MLBB Live Draft Coach v6 (Timeout & Concurrency Fix)

Fixes v5 failing to sync on Render Free tier:
- Replaced `waitUntil: 'networkidle'` with `domcontentloaded` + bounded waits so pages don't hang.
- Added 5s `AbortController` timeouts to every `mobilelegends.com/rank` pagination request and capped pagination at 8 pages.
- Removed the aggressive `scrollTo` + generic button-click loop on `mobilelegends.com/rank`.
- Capped `mlbb.gg` scrolling to 2 fast passes per lane.
- Deduplicated concurrent `/api/meta` requests so multiple clicks/loads don't launch multiple Chromium instances and crash memory.
- Updated `public/index.html` to display the exact error message in the header status bar.
