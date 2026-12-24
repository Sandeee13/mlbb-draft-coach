import express from 'express';
import cors from 'cors';
import * as cheerio from 'cheerio';
import { chromium } from 'playwright';

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.static('public'));

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const cache = { data: null, updatedAt: 0 };

async function scrapeOfficialMLBB() {
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const captured = [];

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
        // ignore non-json responses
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
          winRate: d.main_hero_win_rate ?? null,
          pickRate: d.main_hero_appearance_rate ?? null,
          banRate: d.main_hero_ban_rate ?? null,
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
    if (browser) await browser.close();
  }
}

async function scrapeMLBBGG() {
  try {
    const res = await fetch('https://mlbb.gg/', {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MLBB-Draft-Coach/1.0)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const $ = cheerio.load(html);

    const tierMap = {};
    $('[data-tier], .tier-row, .hero-card, a[href*="/heroes/"]').each((_, el) => {
      const name = $(el).find('.hero-name, .name').text().trim() || $(el).text().trim();
      const tier = $(el).closest('[data-tier]').attr('data-tier') || null;
      if (name && name.length > 1 && name.length < 24 && !tierMap[name.toLowerCase()]) {
        tierMap[name.toLowerCase()] = { name, tier: tier || 'META', source: 'mlbb.gg' };
      }
    });
    return Object.values(tierMap);
  } catch (err) {
    console.warn('[mlbb.gg] Scrape failed:', err.message);
    return [];
  }
}

async function fetchMLBBDexFallback() {
  try {
    const res = await fetch('https://mlbbdex.com/api/v1/rankings');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn('[MLBBDex fallback] Failed:', err.message);
    return null;
  }
}

async function buildMergedMeta() {
  const [official, gg, dexFallback] = await Promise.all([
    scrapeOfficialMLBB(),
    scrapeMLBBGG(),
    fetchMLBBDexFallback(),
  ]);

  const merged = {};
  for (const h of official) merged[h.name.toLowerCase()] = { ...h };
  for (const h of gg) {
    const key = h.name.toLowerCase();
    merged[key] = {
      ...(merged[key] || { name: h.name }),
      tier: h.tier || merged[key]?.tier || null,
      mlbbgg: true,
    };
  }

  return {
    updatedAt: new Date().toISOString(),
    sources: {
      officialCount: official.length,
      mlbbggCount: gg.length,
      fallbackAvailable: Boolean(dexFallback),
    },
    heroes: Object.values(merged),
    fallback: official.length === 0 ? dexFallback : null,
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
  console.log(`MLBB Draft Coach running on port ${PORT}`);
});
