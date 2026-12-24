import express from 'express';
import cors from 'cors';
import { chromium } from 'playwright';

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.static('public'));

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const PRO_WEIGHT = 0.65;
const RANK_WEIGHT = 0.35;

const cache = { data: null, updatedAt: 0 };
let syncInProgress = null;

const MLBBGG_PRO_LANES = [
  { lane: 'Roam', url: 'https://mlbb.gg/statistics?lane=Roam&mode=pro' },
  { lane: 'EXP', url: 'https://mlbb.gg/statistics?lane=Exp+Lane&mode=pro' },
  { lane: 'Jungle', url: 'https://mlbb.gg/statistics?lane=Jungle&mode=pro' },
  { lane: 'Mid', url: 'https://mlbb.gg/statistics?lane=Mid+Lane&mode=pro' },
  { lane: 'Gold', url: 'https://mlbb.gg/statistics?lane=Gold+Lane&mode=pro' },
];

const MLBBGG_RANK_LANES = [
  { lane: 'Roam', url: 'https://mlbb.gg/statistics?lane=Roam&mode=rank&rank_filter=Mythic' },
  { lane: 'EXP', url: 'https://mlbb.gg/statistics?lane=Exp+Lane&mode=rank&rank_filter=Mythic' },
  { lane: 'Jungle', url: 'https://mlbb.gg/statistics?lane=Jungle&mode=rank&rank_filter=Mythic' },
  { lane: 'Mid', url: 'https://mlbb.gg/statistics?lane=Mid+Lane&mode=rank&rank_filter=Mythic' },
  { lane: 'Gold', url: 'https://mlbb.gg/statistics?lane=Gold+Lane&mode=rank&rank_filter=Mythic' },
];

function normName(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Weighted blend: 65% mlbb.gg Pro + 35% mlbb.gg Mythic Rank.
 * If only one source has a value for a metric, returns that value directly.
 */
function blendMetric(proVal, rankVal) {
  const hasPro = typeof proVal === 'number' && !Number.isNaN(proVal);
  const hasRank = typeof rankVal === 'number' && !Number.isNaN(rankVal);
  if (hasPro && hasRank) {
    return Number((proVal * PRO_WEIGHT + rankVal * RANK_WEIGHT).toFixed(4));
  }
  if (hasPro) return Number(proVal.toFixed(4));
  if (hasRank) return Number(rankVal.toFixed(4));
  return null;
}

/**
 * Scrapes a single mlbb.gg lane statistics page (Pro or Mythic Rank).
 * Table headers on mlbb.gg:
 * RANK | LANE | HERO | TIER | WIN RATE | BAN RATE | PICK RATE | ROLES
 */
async function scrapeMLBBGGLane(browser, modeLabel, lane, url, errors, debug) {
  const page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  });
  const dedup = {};
  const debugKey = `${modeLabel}:${lane}`;

  const parseCurrentDom = async () => {
    const result = await page.evaluate((laneName) => {
      const out = [];
      const parsePct = (s) => {
        if (!s) return null;
        const m = String(s).match(/([0-9]+(?:\.[0-9]+)?)%/);
        return m ? parseFloat(m[1]) / 100 : null;
      };

      // Strategy A: Parse HTML <table> rows using dynamic header column mapping
      const tables = document.querySelectorAll('table');
      for (const table of tables) {
        const headers = Array.from(table.querySelectorAll('thead th, tr th')).map((th) =>
          (th.innerText || '').replace(/\s+/g, ' ').trim().toUpperCase()
        );
        const idxHero = headers.findIndex((h) => h.includes('HERO'));
        const idxTier = headers.findIndex((h) => h.includes('TIER'));
        const idxWR = headers.findIndex((h) => h.includes('WIN RATE') || h === 'WR');
        const idxBR = headers.findIndex((h) => h.includes('BAN RATE') || h === 'BR');
        const idxPR = headers.findIndex((h) => h.includes('PICK RATE') || h === 'PR');

        const bodyRows = table.querySelectorAll('tbody tr');
        for (const tr of bodyRows) {
          const cells = Array.from(tr.querySelectorAll('td'));
          if (cells.length < 5) continue;

          const heroCell = idxHero >= 0 ? cells[idxHero] : cells[2];
          const tierCell = idxTier >= 0 ? cells[idxTier] : cells[3];
          const wrCell = idxWR >= 0 ? cells[idxWR] : cells[4];
          const brCell = idxBR >= 0 ? cells[idxBR] : cells[5];
          const prCell = idxPR >= 0 ? cells[idxPR] : cells[6];

          let name = (heroCell?.innerText || '').split('\n')[0].trim();
          if (!name) {
            const img = heroCell?.querySelector('img[alt]');
            if (img) name = img.getAttribute('alt').trim();
          }
          name = name.replace(/\s+(SS|S\+|S|A|B|C|D)\b.*$/i, '').trim();
          if (!name || name.length < 2 || name.length > 28) continue;

          const tierText = (tierCell?.innerText || '').trim().toUpperCase();
          const tierMatch = tierText.match(/^(SS|S\+|S|A|B|C|D)$/);

          const winRate = parsePct(wrCell?.innerText);
          const banRate = parsePct(brCell?.innerText);
          const pickRate = parsePct(prCell?.innerText);

          if (winRate == null && banRate == null && pickRate == null) continue;

          out.push({
            name,
            lane: laneName,
            tier: tierMatch ? tierMatch[1] : null,
            winRate,
            banRate,
            pickRate,
          });
        }
      }

      // Strategy B: Fallback for div/role="row" layouts ([WIN RATE, BAN RATE, PICK RATE])
      if (out.length === 0) {
        const candidates = document.querySelectorAll('[role="row"], tr, a[href*="/heroes/"], .stat-row');
        for (const el of candidates) {
          const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
          if (!text || text.length > 260) continue;

          const pcts = [...text.matchAll(/([0-9]+(?:\.[0-9]+)?)%/g)].map((m) => parseFloat(m[1]) / 100);
          if (pcts.length < 2) continue;

          const winRate = pcts[0];
          const banRate = pcts[1] ?? null;
          const pickRate = pcts[2] ?? null;

          const tierMatch = text.match(/\b(SS|S\+|S|A|B|C|D)\b/);
          const link = el.querySelector('a[href*="/heroes/"]') || (el.matches('a[href*="/heroes/"]') ? el : null);
          let name = '';
          if (link) {
            name = (link.getAttribute('title') || link.innerText || '').split('\n')[0].trim();
          }
          if (!name) {
            const img = el.querySelector('img[alt]');
            if (img) name = img.getAttribute('alt').trim();
          }
          name = name.replace(/\s+(SS|S\+|S|A|B|C|D)\b.*$/i, '').replace(/\d+(?:\.\d+)?%.*$/, '').trim();
          if (!name || name.length < 2 || name.length > 28) continue;

          out.push({
            name,
            lane: laneName,
            tier: tierMatch ? tierMatch[1].toUpperCase() : null,
            winRate,
            banRate,
            pickRate,
          });
        }
      }

      return {
        rows: out,
        tableCount: tables.length,
        pageTitle: document.title || '',
      };
    }, lane);

    debug.meta[debugKey] = { tableCount: result.tableCount, pageTitle: result.pageTitle };

    let added = 0;
    for (const r of result.rows) {
      const k = normName(r.name);
      if (!k) continue;
      if (!dedup[k]) {
        dedup[k] = r;
        added++;
      }
    }
    return added;
  };

  try {
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    debug.statuses[debugKey] = resp ? resp.status() : null;

    await page.waitForTimeout(2200);
    await parseCurrentDom();

    // Scroll & click "Load more" / "Show more" / "Next" up to 6 times to capture full lane lists
    for (let i = 0; i < 6; i++) {
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
        const btns = Array.from(document.querySelectorAll('button, a'));
        const nextBtn = btns.find((b) => {
          const t = (b.innerText || '').trim().toLowerCase();
          if (b.disabled || b.getAttribute('aria-disabled') === 'true') return false;
          return t === 'load more' || t === 'show more' || t === 'next' || t === 'see more';
        });
        if (nextBtn) nextBtn.click();
      }).catch(() => {});
      await page.waitForTimeout(800);
      const added = await parseCurrentDom();
      if (added === 0) break;
    }

    return Object.values(dedup);
  } catch (err) {
    errors.push(`mlbb.gg ${debugKey} failed: ${err.message}`);
    return Object.values(dedup);
  } finally {
    await page.close().catch(() => {});
  }
}

async function buildMergedMeta() {
  const proResults = {};
  const rankResults = {};
  let browser;
  const errors = [];
  const debug = { statuses: {}, meta: {} };

  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    for (const { lane, url } of MLBBGG_PRO_LANES) {
      proResults[lane] = await scrapeMLBBGGLane(browser, 'pro', lane, url, errors, debug);
    }
    for (const { lane, url } of MLBBGG_RANK_LANES) {
      rankResults[lane] = await scrapeMLBBGGLane(browser, 'rank', lane, url, errors, debug);
    }
  } catch (err) {
    errors.push(`Browser error: ${err.message}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }

  const merged = {};

  const ensureHero = (name) => {
    const k = normName(name);
    if (!merged[k]) {
      merged[k] = {
        name,
        pro: null,
        rank: null,
        winRate: null,
        banRate: null,
        pickRate: null,
        tier: null,
        counters: [],
        lanes: { pro: {}, rank: {} },
        sources: [],
      };
    }
    return merged[k];
  };

  let proTotal = 0;
  for (const [lane, list] of Object.entries(proResults)) {
    proTotal += list.length;
    for (const item of list) {
      const hero = ensureHero(item.name);
      if (!hero.sources.includes('mlbb.gg/pro')) hero.sources.push('mlbb.gg/pro');
      hero.lanes.pro[lane] = {
        tier: item.tier,
        winRate: item.winRate,
        banRate: item.banRate,
        pickRate: item.pickRate,
      };
      const prev = hero.pro;
      if (!prev || (item.pickRate ?? 0) >= (prev.pickRate ?? 0)) {
        hero.pro = {
          lane,
          tier: item.tier,
          winRate: item.winRate,
          banRate: item.banRate,
          pickRate: item.pickRate,
        };
        if (item.tier) hero.tier = item.tier;
      }
    }
  }

  let rankTotal = 0;
  for (const [lane, list] of Object.entries(rankResults)) {
    rankTotal += list.length;
    for (const item of list) {
      const hero = ensureHero(item.name);
      if (!hero.sources.includes('mlbb.gg/rank-mythic')) hero.sources.push('mlbb.gg/rank-mythic');
      hero.lanes.rank[lane] = {
        tier: item.tier,
        winRate: item.winRate,
        banRate: item.banRate,
        pickRate: item.pickRate,
      };
      const prev = hero.rank;
      if (!prev || (item.pickRate ?? 0) >= (prev.pickRate ?? 0)) {
        hero.rank = {
          lane,
          tier: item.tier,
          winRate: item.winRate,
          banRate: item.banRate,
          pickRate: item.pickRate,
        };
        // Only use Mythic Rank tier if Pro didn't already assign a tier
        if (!hero.tier && item.tier) hero.tier = item.tier;
      }
    }
  }

  if (proTotal === 0) errors.push('mlbb.gg Pro returned 0 heroes');
  if (rankTotal === 0) errors.push('mlbb.gg Mythic Rank returned 0 heroes');

  // Apply the 65% Pro / 35% Mythic Rank blend to every hero
  for (const hero of Object.values(merged)) {
    hero.winRate = blendMetric(hero.pro?.winRate, hero.rank?.winRate);
    hero.pickRate = blendMetric(hero.pro?.pickRate, hero.rank?.pickRate);
    hero.banRate = blendMetric(hero.pro?.banRate, hero.rank?.banRate);
    hero.blendWeights = { pro: PRO_WEIGHT, rank: RANK_WEIGHT };
  }

  return {
    updatedAt: new Date().toISOString(),
    weights: { pro: PRO_WEIGHT, rank: RANK_WEIGHT },
    sources: {
      uniqueHeroes: Object.keys(merged).length,
      proTotal,
      rankTotal,
      proByLane: Object.fromEntries(Object.entries(proResults).map(([l, a]) => [l, a.length])),
      rankByLane: Object.fromEntries(Object.entries(rankResults).map(([l, a]) => [l, a.length])),
    },
    debug,
    errors,
    heroes: Object.values(merged),
  };
}

app.get('/api/meta', async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  const isFresh = cache.data && Date.now() - cache.updatedAt < CACHE_TTL_MS;
  if (!forceRefresh && isFresh) return res.json({ cached: true, ...cache.data });

  if (!syncInProgress) {
    syncInProgress = buildMergedMeta()
      .then((data) => {
        if (data.heroes.length > 0) {
          cache.data = data;
          cache.updatedAt = Date.now();
        }
        return data;
      })
      .finally(() => {
        syncInProgress = null;
      });
  }

  const data = await syncInProgress;
  res.json({ cached: false, ...data });
});

app.get('/health', (_req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`MLBB Draft Coach v9 (mlbb.gg only: Pro 65% / Mythic Rank 35%) running on port ${PORT}`);
});
