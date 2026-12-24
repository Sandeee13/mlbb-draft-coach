import express from 'express';
import cors from 'cors';
import { chromium } from 'playwright';

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.static('public'));

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const cache = { data: null, updatedAt: 0 };
let syncInProgress = null;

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

function extractOfficialRecords(payload) {
  return (
    payload?.data?.records ||
    payload?.data?.list ||
    payload?.records ||
    []
  );
}

function addOfficialRecords(records, heroesMap) {
  let added = 0;
  for (const item of records) {
    const d = item.data || item;
    const name = d.main_hero?.data?.name || d.hero_name || d.name;
    if (!name) continue;
    const key = name.toLowerCase();
    if (!heroesMap[key]) added++;
    heroesMap[key] = {
      name,
      winRate: parsePercent(d.main_hero_win_rate),
      pickRate: parsePercent(d.main_hero_appearance_rate),
      banRate: parsePercent(d.main_hero_ban_rate),
      counters: (d.sub_hero || []).map((c) => c.hero?.data?.name).filter(Boolean),
      source: 'mobilelegends.com/rank',
    };
  }
  return added;
}

/**
 * 1. Official MLBB Rank Stats (https://www.mobilelegends.com/rank)
 * Fast capture + bounded API pagination (5s timeout per fetch, max 8 pages).
 */
async function scrapeOfficialMLBB(browser, errors) {
  const page = await browser.newPage();
  const captured = [];
  let rankRequest = null;

  try {
    page.on('response', async (res) => {
      try {
        const ct = res.headers()['content-type'] || '';
        if (!ct.includes('application/json')) return;
        const json = await res.json();
        const text = JSON.stringify(json);
        if (text.includes('main_hero_win_rate') || text.includes('main_hero_ban_rate')) {
          captured.push(json);
          if (!rankRequest) {
            const req = res.request();
            rankRequest = {
              url: req.url(),
              method: req.method(),
              headers: req.headers(),
              postData: req.method() === 'POST' ? req.postData() : null,
            };
          }
        }
      } catch {
        // ignore non-JSON or aborted responses
      }
    });

    await page.goto('https://www.mobilelegends.com/rank', {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    });
    // Wait up to 8s for the initial rank JSON response
    for (let i = 0; i < 16 && captured.length === 0; i++) {
      await page.waitForTimeout(500);
    }
    await page.waitForTimeout(800);

    const heroes = {};
    for (const payload of captured) {
      addOfficialRecords(extractOfficialRecords(payload), heroes);
    }

    // If we only got the initial page (~20 heroes), replay the POST API safely
    if (rankRequest && rankRequest.method === 'POST' && rankRequest.postData && Object.keys(heroes).length <= 25) {
      const fetchHeaders = {};
      for (const [k, v] of Object.entries(rankRequest.headers || {})) {
        const lk = k.toLowerCase();
        if (['content-type', 'accept', 'x-actid', 'x-appid', 'x-lang', 'x-token', 'authorization'].includes(lk)) {
          fetchHeaders[k] = v;
        }
      }

      try {
        const baseBody = JSON.parse(rankRequest.postData);

        const safePost = async (body) => {
          return await page.evaluate(
            async ({ url, headers, body }) => {
              const ctrl = new AbortController();
              const timer = setTimeout(() => ctrl.abort(), 5000);
              try {
                const r = await fetch(url, {
                  method: 'POST',
                  headers,
                  body: JSON.stringify(body),
                  signal: ctrl.signal,
                });
                return await r.json();
              } finally {
                clearTimeout(timer);
              }
            },
            { url: rankRequest.url, headers: fetchHeaders, body }
          );
        };

        // Attempt 1: Single request asking for 200 heroes
        const bigBody = { ...baseBody };
        if ('pageSize' in baseBody) bigBody.pageSize = 200;
        if ('page_size' in baseBody) bigBody.page_size = 200;
        if ('size' in baseBody) bigBody.size = 200;
        if (!('pageSize' in bigBody) && !('page_size' in bigBody) && !('size' in bigBody)) {
          bigBody.pageSize = 200;
        }
        if ('pageIndex' in baseBody) bigBody.pageIndex = 1;
        if ('page_index' in baseBody) bigBody.page_index = 1;
        if ('page' in baseBody) bigBody.page = 1;

        try {
          const bigResp = await safePost(bigBody);
          addOfficialRecords(extractOfficialRecords(bigResp), heroes);
        } catch (e) {
          errors.push(`Official big-page failed: ${e.message}`);
        }

        // Attempt 2: If still <= 25, paginate pages 2..8
        if (Object.keys(heroes).length <= 25) {
          const pageKey =
            'pageIndex' in baseBody ? 'pageIndex' :
            'page_index' in baseBody ? 'page_index' :
            'page' in baseBody ? 'page' : 'pageIndex';

          for (let p = 2; p <= 8; p++) {
            try {
              const resp = await safePost({ ...baseBody, [pageKey]: p });
              const recs = extractOfficialRecords(resp);
              if (!recs.length) break;
              const added = addOfficialRecords(recs, heroes);
              if (added === 0) break;
            } catch (e) {
              errors.push(`Official page ${p} failed: ${e.message}`);
              break;
            }
          }
        }
      } catch (err) {
        errors.push(`Official pagination parse failed: ${err.message}`);
      }
    }

    return Object.values(heroes);
  } catch (err) {
    errors.push(`Official MLBB scrape failed: ${err.message}`);
    console.warn('[Official MLBB] Scrape failed:', err.message);
    return [];
  } finally {
    await page.close().catch(() => {});
  }
}

/**
 * 2. MLBB.GG Pro Mode Statistics (all 5 lanes)
 * Uses domcontentloaded + short waits so Render Free tier doesn't time out.
 */
async function scrapeMLBBGGProLane(browser, lane, url, errors) {
  const page = await browser.newPage();
  const dedup = {};

  const parseCurrentDom = async () => {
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

    let added = 0;
    for (const r of rows) {
      const k = r.name.toLowerCase();
      if (!dedup[k]) {
        dedup[k] = r;
        added++;
      }
    }
    return added;
  };

  try {
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await page.waitForTimeout(1500);
    await parseCurrentDom();

    // At most 2 fast scroll/load-more passes to stay well under Render timeouts
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
        const btns = Array.from(document.querySelectorAll('button, a'));
        const nextBtn = btns.find((b) => {
          const t = (b.innerText || '').trim().toLowerCase();
          if (b.disabled || b.getAttribute('aria-disabled') === 'true') return false;
          return t === 'load more' || t === 'show more' || t === 'next';
        });
        if (nextBtn) nextBtn.click();
      }).catch(() => {});
      await page.waitForTimeout(700);
      const added = await parseCurrentDom();
      if (added === 0) break;
    }

    return Object.values(dedup);
  } catch (err) {
    errors.push(`mlbb.gg ${lane} failed: ${err.message}`);
    console.warn(`[mlbb.gg ${lane}] Scrape failed:`, err.message);
    return Object.values(dedup);
  } finally {
    await page.close().catch(() => {});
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

    official = await scrapeOfficialMLBB(browser, errors);
    if (!official.length) {
      errors.push('mobilelegends.com/rank returned 0 heroes');
    }

    // Run sequentially to keep RAM usage low on Render Free tier
    for (const { lane, url } of MLBBGG_PRO_LANES) {
      ggResults[lane] = await scrapeMLBBGGProLane(browser, lane, url, errors);
    }
    const ggTotalCheck = Object.values(ggResults).reduce((s, a) => s + a.length, 0);
    if (!ggTotalCheck) {
      errors.push('mlbb.gg returned 0 heroes');
    }
  } catch (err) {
    console.warn('[Browser] Launch/scrape failed:', err.message);
    errors.push(`Browser error: ${err.message}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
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

  // Deduplicate concurrent sync requests so Playwright doesn't OOM Render Free tier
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
  console.log(`MLBB Draft Coach v6 running on port ${PORT}`);
});
