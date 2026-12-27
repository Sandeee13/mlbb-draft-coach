# Kodigo ni Shein v69

- Plans Marcel + Zetian and Khufra + Xavier. Picking one of a pair gives the other priority (`COMBOS`).

- Xavier is the top ban when we are not taking him and their Mid is open: in ban phase two, or at any time with Yu Zhong + Zetian planned.

- EXP rules: Phoveus against 2+ dash heroes; otherwise Esmeralda (with Carmilla or Belerick roam) against Lapu-Lapu when Yu Zhong is gone.

- The planned draft defaults to the one that scores best against their Enemy Comfort heroes, marked (Best). A manual choice holds until a new draft or a comfort change.

- Plan **Freya gold + kimmy mid**: Yu Zhong, Fredrinn, Kimmy, Angela, Freya, with backups for EXP and Jungle.

- EXP, Mid or Jungle must include a damage dealer besides Gold (`isDealer`); this overrides plan priority.

> The Coach and Analytics tabs have been removed; notes below that mention them are history. Comfort ratings are per lane.

- Ban order is score-based; `BAN_BOOST` lifts Hirara, Marcel, Lukas and Belerick. `PICK_NUDGE` favours Carmilla.

- Enemy Comfort tab: their comfort heroes per lane (saved per phone) shape the draft, predictions and bans.

- Sides are shown as First pick and Second pick.

- Only Yu Zhong is fixed in the default plan; the other four lanes adapt to the draft.

- Planned draft drop-down in the team panel: Signature, Freya gold + YSS, Kimmy + Estes, Karrie + Kalea, Ixia + Diggie.
- Meta picks first; a pair is taken together when possible and not opened while the other half is exposed.

- With a tested duo planned, the duo is picked first and EXP last, chosen to counter the enemy EXP laner.

- While a tested duo is possible, Yu Zhong has no priority: EXP is whoever helps the five most.

- Mid: every open mid (except Rafaela) is scored on the draft plus team fit (`FIT`, `ENGAGERS`, `DASHERS`; applies to every lane). Dori and Xavier get a small nudge only.

- Tested duos (`DUOS`: Karrie+Kalea, Ixia+Diggie, Kimmy+Estes): the plan is built around one with Yu Zhong. Kimmy and Estes added to the team pool. Diggie or Estes drafts need a tank from another lane (usually Fredrinn).
- Ranked mode: 5 bans per team (3 each, then 2 each), then picks.
- If the enemy picks Minsitthar or Khufra, dash-reliant heroes are no longer suggested.

- Ixia needs a setter (`IXIA_SETTERS`: Atlas, Tigreal, Kaja). The pick call suggests her only after one is locked.
- Against two or more enemy tanks, a tank shredder (`SHREDDERS`) is favoured. Single-target lockdown pairs with `FOCUS_DPS`.
- M8 Wildcard meta (`M8_CONTEST`, `GOD_PICKS`): Kalea and Freya are taken or banned first; Freya takes EXP only when Yu Zhong is unavailable.
- Look-ahead: simulates each candidate pick, the enemy's likely replies and our answer (`LA_REPLIES`, `LA_MARGIN`). Details are on the Coach tab.
- Contested heroes (pick + ban rate 30%+) are taken first, flex ones ahead of all others. Enemy prediction ignores our comfort bonus.
- Draft framework: picks are scored by meta, comfort, synergy, composition, counter and flexibility, in that order (`FW_WEIGHTS`, `FW_LATE`). The Coach tab shows the win condition, 10 composition needs, a final check and the purpose of each pick. Bans are labelled by category.
- Denial picks: a hero the enemy is likely to take is suggested if it fills an open lane for us and costs at most `DENY_MAX_COST` (2) odds points. It never replaces Yu Zhong.
- Pick order: an open SS/S+ flex hero in the plan is taken before single-lane heroes, unless the enemy is likely to take one of those.
- Ban suggestions no longer include our players' comfort heroes (`PLAYER_ORDER`) while Team pool is On.
- With Atlas or Tigreal planned, Diggie is the first ban suggestion.

## Release v26

Changes from v25:
- **Saber** is out of the Jungle pool, forced to D tier and never suggested as our pick or ban (`NEVER_SUGGEST` in `public/index.html`). It can still be logged as an enemy pick.
- **Ban-driven tiers:** a hero picked less than the typical hero, with a ban rate of 10%+ and a win rate under 53%, is capped at A.
- Both rules are re-applied after every Sync.

## Previous release (v25)

Changes from v24:
- **Bans are entered per team, not alternating:** your 3 then the enemy's 3; in MPL's second phase your 2 then their 2. A **Ban all** button takes the suggestions in one tap.

## Previous release (v24)

Changes from v23:
- **Compact Draft screen:** bans on top, your team left, enemy right, heroes in the middle, and one call with one reason and one warning below. The comps and full lists moved to the Coach tab.
- **Pick order:** which planned hero to take now and which can wait.
- **Last pick:** if your side picks last, the most matchup-dependent lane is held for it.
- **Lane matchups:** EXP, Mid and Gold, from the listed counters.
- **Enemy prediction:** likely next picks, used for warnings.
- **Bans:** heroes the enemy can no longer use are skipped.
- **Enemy flex picks:** shown with every lane they could still be.

## Previous release (v23)

Changes from v22:
- **Odds no longer cap at 75%:** a smooth curve replaces the hard limit, and the Best vs Enemy card shows its difference from the Goal Comp.
- **Enemy look-ahead:** open strong counters are flagged, counted slightly against unlocked picks, and suggested for bans. Heroes in your planned comp are never suggested as bans.
- **Player comfort** (Comps tab): Weak / OK / Main per hero in each lane, shared by all phones (see Shared comfort setup).
- **Swap reasons:** each difference from the Goal Comp is explained with the odds points it adds.

## Previous release (v22)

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

## Tournament bans
Tournament is the default mode. A hero can be banned only once. In Ranked, both teams can ban the same hero.
Bans alternate one at a time with no duplicates: 1st pick opens the first ban phase, 2nd pick opens the second.

## Duo plans
With a duo plan chosen, Carmilla and Xavier are prioritized and Yu Zhong gets no priority, even if the duo gets broken. The Signature plan is unchanged.

## Shared comfort setup (one time)
Comfort ratings and the pinned comp are shared by everyone who opens the site. Render's free plan erases local files on restart, so connect a free database:
1. Sign up at upstash.com and create a Redis database (pick Singapore if offered).
2. On the database page, open the REST section and copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
3. In Render, open your service, go to Environment, add both variables with those values, and save so it redeploys.
4. Open the site on the phone that already has your comforts set, so it is the first to share them. The Comps tab should say "Shared with everyone who opens this site."

Keep the token private: never commit it to GitHub. Anyone who has the site link can change these settings.

## Deploy (GitHub + Render)
1. Unzip `kodigo-ni-shein-v69-deploy.zip`.
2. Replace all 6 root items (`package.json`, `server.js`, `Dockerfile`, `.dockerignore`, `README.md`, and `public/`) in your `kodigo-ni-shein` GitHub repository and commit.
3. Render automatically redeploys using the Docker Web Service config (Region: Singapore, Health Check Path: `/health`).
4. Open the URL and tap **Sync** once to load live stats (confirm top-left shows **v69**).
