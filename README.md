# MLBB Live Draft Coach v13 (Hardcoded Pro Counters + Live Stats & Synergies)

Changes from v12:
- **Hardcoded Pro Counters from `MLBB_GG_Pro_Counters_and_Synergies_134_Heroes.pdf`:** Integrated structured `counterTiers` (`high`, `medium`, `low`) for all 128 captured heroes directly into `public/index.html` (with 11 marked `counterPartial: true`). The 6 heroes not retrieved in the PDF (`Argus`, `Dori`, `Eudora`, `Hirara`, `Lunox`, `Marcel`) keep fallback counters and can still receive live counter updates.
- **Hardcoded Pro Synergies (Freya):** Added Freya's verified Pro Synergy list (`Estes`, `Diggie`, `Angela`, `Faramis`, `Mathilda`, `Floryn`, `Zhuxin`).
- **Weighted Counter Scoring:** Coach now weights High (`+34` pick / `+28` ban), Medium (`+22` pick / `+18` ban), and Low (`+12` pick / `+10` ban) counters and displays `(H)`, `(M)`, `(L)` tags in recommendations.
- **Preserved PDF Data:** Live counter scraping fills in missing heroes without overwriting hardcoded `counterTiers`.
