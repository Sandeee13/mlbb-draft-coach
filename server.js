import express from 'express';
import cors from 'cors';
import { chromium } from 'playwright';

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.static('public'));

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const cache = { data: null, updatedAt: 0 };

const MLBBGG_PRO_LANES = [
  { lane: 'Roam', url: 'https://mlbb.gg/statistics?lane=Roam&mode=pro' },
  { lane: 'EXP', url: 'https://mlbb.gg/statistics?lane=Exp+Lane&mode=pro' },
  { lane: 'Jungle', url: 'https://mlbb.gg/statistics?lane=Jungle&mode=pro' },
  { lane: 'Mid', url: 'https://mlbb.gg/statistics?lane=Mid+Lane&mode=pro' },
  { lane: 'Gold', url: 'https://mlbb.gg/statistics?lane=Gold+Lane&mode=pro' },
];

function parsePercent(str) {
  if (str == null) return null;
  if (typeof str === 'number') return str > 1 ? str / 100 : str;
  const m = String(str).match(/([0-9]+(?:\.[0-9]+)?)/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return n > 1 ? n / 100 : n;
}

/**
 * 1. Official MLBB Rank Stats (https://www.mobilelegends.com/rank)
 */
async function scrapeOfficialMLBB(browser) {
  const page = await browser.newPage();
  const captured = [];
  try {
    page.on('response', async (res) => {
      try {
        const ct = res.headers()['content-type'] || '';
        if (!ct.includes('application/json')) return;
        const json = await res.json();
        const text = JSON.stringify(json);
        if (text.includes('main_hero_win_rate') || text.includes('main_hero_ban_rate')) {
          captured.push(json);
        }
      } catch {
        // ignore non-JSON or aborted responses
      }
    });

    await page.goto('https://www.mobilelegends.com/rank', {
      waitUntil: 'networkidle',
      timeout: 30000,
    });
    await page.waitForTimeout(2000);

    const heroes = {};
    for (const payload of captured) {
      const records =
        payload?.data?.records ||
        payload?.data?.list ||
        payload?.records ||
        [];
      for (const item of records) {
        const d = item.data || item;
        const name = d.main_hero?.data?.name || d.hero_name || d.name;
        if (!name) continue;
        heroes[name.toLowerCase()] = {
          name,
          winRate: parsePercent(d.main_hero_win_rate),
          pickRate: parsePercent(d.main_hero_appearance_rate),
          banRate: parsePercent(d.main_hero_ban_rate),
          counters: (d.sub_hero || []).map((c) => c.hero?.data?.name).filter(Boolean),
          source: 'mobilelegends.com/rank',
        };
      }
    }
    return Object.values(heroes);
  } catch (err) {
    console.warn('[Official MLBB] Scrape failed:', err.message);
    return [];
  } finally {
    await page.close();
  }
}

/**
 * 2. MLBB.GG Pro Mode Statistics (all 5 lanes)
 * Parses rendered rows containing Tier (SS/S+/S/A/B/C/D), hero name, WR%, BR%, PR%.
 */
async function scrapeMLBBGGProLane(browser, lane, url) {
  const page = await browser.newPage();
  try {
    await page.setExtraHTTPHeaders({
      'Accept-Language': 'en-US,en;q=0.9',
    });
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(1800);

    const rows = await page.evaluate((laneName) => {
      const out = [];
      const candidates = document.querySelectorAll('tr, [role="row"], a[href*="/heroes/"], .stat-row, li');
      for (const el of candidates) {
        const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (!text || text.length > 220) continue;
        const wr = text.match(/WR\s*([0-9]+(?:\.[0-9]+)?)%/i);
        const br = text.match(/BR\s*([0-9]+(?:\.[0-9]+)?)%/i);
        const pr = text.match(/PR\s*([0-9]+(?:\.[0-9]+)?)%/i);
        if (!wr && !br && !pr) continue;

        const tierMatch = text.match(/\b(SS|S\+|S|A|B|C|D)\b/);
        const link = el.querySelector('a[href*="/heroes/"]') || (el.matches('a[href*="/heroes/"]') ? el : null);
        let name = '';
        if (link) {
          name = (link.getAttribute('title') || link.innerText || '').split('\n')[0].trim();
          if (!name) {
            const img = link.querySelector('img[alt]');
            if (img) name = img.getAttribute('alt').trim();
          }
        }
        if (!name) {
          const img = el.querySelector('img[alt]');
          if (img) name = img.getAttribute('alt').trim();
        }
        name = name.replace(/\s+(SS|S\+|S|A|B|C|D)\b.*$/i, '').trim();
        if (!name || name.length < 2 || name.length > 24) continue;

        out.push({
          name,
          lane: laneName,
          tier: tierMatch ? tierMatch[1].toUpperCase() : null,
          winRate: wr ? parseFloat(wr[1]) / 100 : null,
          banRate: br ? parseFloat(br[1]) / 100 : null,
          pickRate: pr ? parseFloat(pr[1]) / 100 : null,
        });
      }
      return out;
    }, lane);

    const dedup = {};
    for (const r of rows) {
      const k = r.name.toLowerCase();
      if (!dedup[k]) dedup[k] = r;
    }
    return Object.values(dedup);
  } catch (err) {
    console.warn(`[mlbb.gg ${lane}] Scrape failed:`, err.message);
    return [];
  } finally {
    await page.close();
  }
}

async function buildMergedMeta() {
  let official = [];
  const ggResults = {};
  let browser;
  const errors = [];

  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    official = await scrapeOfficialMLBB(browser);
    if (!official.length) {
      errors.push('mobilelegends.com/rank returned 0 heroes');
    }

    // Run sequentially to keep RAM usage low on Render Free tier
    for (const { lane, url } of MLBBGG_PRO_LANES) {
      ggResults[lane] = await scrapeMLBBGGProLane(browser, lane, url);
    }
    const ggTotalCheck = Object.values(ggResults).reduce((s, a) => s + a.length, 0);
    if (!ggTotalCheck) {
      errors.push('mlbb.gg returned 0 heroes');
    }
  } catch (err) {
    console.warn('[Browser] Launch/scrape failed:', err.message);
    errors.push(err.message);
  } finally {
    if (browser) await browser.close();
  }

  const merged = {};
  for (const h of official) {
    merged[h.name.toLowerCase()] = {
      name: h.name,
      official: {
        winRate: h.winRate,
        pickRate: h.pickRate,
        banRate: h.banRate,
      },
      mlbbgg: null,
      winRate: h.winRate,
      pickRate: h.pickRate,
      banRate: h.banRate,
      tier: null,
      counters: h.counters || [],
      lanes: {},
      sources: ['mobilelegends.com/rank'],
    };
  }

  let ggTotal = 0;
  for (const [lane, list] of Object.entries(ggResults)) {
    ggTotal += list.length;
    for (const item of list) {
      const k = item.name.toLowerCase();
      if (!merged[k]) {
        merged[k] = {
          name: item.name,
          official: null,
          mlbbgg: null,
          winRate: item.winRate,
          banRate: item.banRate,
          pickRate: item.pickRate,
          tier: item.tier,
          counters: [],
          lanes: {},
          sources: ['mlbb.gg'],
        };
      } else if (!merged[k].sources.includes('mlbb.gg')) {
        merged[k].sources.push('mlbb.gg');
      }
      merged[k].lanes[lane] = {
        tier: item.tier,
        winRate: item.winRate,
        banRate: item.banRate,
        pickRate: item.pickRate,
      };
      merged[k].mlbbgg = {
        lane,
        tier: item.tier,
        winRate: item.winRate,
        banRate: item.banRate,
        pickRate: item.pickRate,
      };
      if (item.tier) merged[k].tier = item.tier;
      if (item.winRate != null) merged[k].winRate = item.winRate;
      if (item.banRate != null) merged[k].banRate = item.banRate;
      if (item.pickRate != null) merged[k].pickRate = item.pickRate;
    }
  }

  return {
    updatedAt: new Date().toISOString(),
    sources: {
      officialCount: official.length,
      mlbbggProTotal: ggTotal,
      mlbbggByLane: Object.fromEntries(
        Object.entries(ggResults).map(([lane, arr]) => [lane, arr.length])
      ),
    },
    errors,
    heroes: Object.values(merged),
  };
}

app.get('/api/meta', async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  const isFresh = cache.data && Date.now() - cache.updatedAt < CACHE_TTL_MS;
  if (!forceRefresh && isFresh) return res.json({ cached: true, ...cache.data });

  const data = await buildMergedMeta();
  cache.data = data;
  cache.updatedAt = Date.now();
  res.json({ cached: false, ...data });
});

app.get('/health', (_req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`MLBB Draft Coach v4 running on port ${PORT}`);
});
