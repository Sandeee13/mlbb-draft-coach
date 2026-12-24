import express from 'express';
import cors from 'cors';
import { chromium } from 'playwright';

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.static('public'));

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MLBBGG_WEIGHT = 0.65;
const OFFICIAL_WEIGHT = 0.35;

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

/**
 * Weighted blend: 65% mlbb.gg + 35% official mobilelegends.com/rank.
 * If only one source has a value for a metric, returns that value directly.
 */
function blendMetric(ggVal, officialVal) {
  const hasGG = typeof ggVal === 'number' && !Number.isNaN(ggVal);
  const hasOff = typeof officialVal === 'number' && !Number.isNaN(officialVal);
  if (hasGG && hasOff) {
    return Number((ggVal * MLBBGG_WEIGHT + officialVal * OFFICIAL_WEIGHT).toFixed(4));
  }
  if (hasGG) return Number(ggVal.toFixed(4));
  if (hasOff) return Number(officialVal.toFixed(4));
  return null;
}

function extractOfficialRecords(payload) {
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload?.data?.records)) return payload.data.records;
  if (Array.isArray(payload?.data?.list)) return payload.data.list;
  if (Array.isArray(payload?.records)) return payload.records;
  return [];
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
 * Primary: Intercepts JSON API responses + safe pagination.
 * Fallback: Scrapes rendered DOM table (RANKING | HERO | PICK RATE | WIN RATE | BAN RATE).
 */
async function scrapeOfficialMLBB(browser, errors, debug) {
  const page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  });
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
        // ignore aborted or non-JSON responses
      }
    });

    const resp = await page.goto('https://www.mobilelegends.com/rank', {
      waitUntil: 'domcontentloaded',
      timeout: 25000,
    });
    debug.officialStatus = resp ? resp.status() : null;

    // Wait up to 10s for the rank API JSON
    for (let i = 0; i < 20 && captured.length === 0; i++) {
      await page.waitForTimeout(500);
    }
    await page.waitForTimeout(1000);

    const heroes = {};
    for (const payload of captured) {
      addOfficialRecords(extractOfficialRecords(payload), heroes);
    }

    debug.officialCapturedResponses = captured.length;
    debug.officialInitialCount = Object.keys(heroes).length;
    debug.officialApiUrl = rankRequest?.url || null;

    // Replay POST API for full hero list if <= 25 returned initially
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

        if (Object.keys(heroes).length <= 25) {
          const pageKey =
            'pageIndex' in baseBody ? 'pageIndex' :
            'page_index' in baseBody ? 'page_index' :
            'page' in baseBody ? 'page' : 'pageIndex';

          for (let p = 2; p <= 8; p++) {
            try {
              const pResp = await safePost({ ...baseBody, [pageKey]: p });
              const recs = extractOfficialRecords(pResp);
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

    // DOM Table Fallback: Column order on mobilelegends.com/rank is
    // RANKING | HERO | PICK RATE | WIN RATE | BAN RATE | COUNTER HERO
    if (Object.keys(heroes).length === 0) {
      const domRows = await page.evaluate(() => {
        const out = [];
        const rows = document.querySelectorAll('table tbody tr, [class*="rank"] [class*="row"], [class*="table"] [class*="item"], tr');
        for (const el of rows) {
          const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
          if (!text || text.length > 260) continue;
          const pcts = [...text.matchAll(/([0-9]+(?:\.[0-9]+)?)%/g)].map((m) => parseFloat(m[1]) / 100);
          if (pcts.length < 3) continue;

          // Extract hero name: strip leading rank number, take text before first percentage
          let beforePct = text.split(/[0-9]+(?:\.[0-9]+)?%/)[0].trim();
          beforePct = beforePct.replace(/^\d+\s+/, '').trim();
          const name = beforePct.split(/\s{2,}/)[0].trim();
          if (!name || name.length < 2 || name.length > 24) continue;

          out.push({
            name,
            pickRate: pcts[0],
            winRate: pcts[1],
            banRate: pcts[2],
            source: 'mobilelegends.com/rank',
          });
        }
        return out;
      });
      debug.officialDomFallbackCount = domRows.length;
      for (const r of domRows) {
        const k = r.name.toLowerCase();
        if (!heroes[k]) heroes[k] = { ...r, counters: [] };
      }
    }

    return Object.values(heroes);
  } catch (err) {
    errors.push(`Official MLBB scrape failed: ${err.message}`);
    return [];
  } finally {
    await page.close().catch(() => {});
  }
}

/**
 * 2. MLBB.GG Pro Mode Statistics (all 5 lanes)
 * Exact table structure from live page:
 * RANK | LANE | HERO | TIER | WIN RATE | BAN RATE | PICK RATE | ROLES
 */
async function scrapeMLBBGGProLane(browser, lane, url, errors, debug) {
  const page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  });
  const dedup = {};

  const parseCurrentDom = async () => {
    const result = await page.evaluate((laneName) => {
      const out = [];
      const parsePct = (s) => {
        if (!s) return null;
        const m = String(s).match(/([0-9]+(?:\.[0-9]+)?)%/);
        return m ? parseFloat(m[1]) / 100 : null;
      };

      // Strategy A: Parse proper HTML <table> rows using header column mapping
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
          if (!name || name.length < 2 || name.length > 24) continue;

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

      // Strategy B: Fallback for div/role="row" layouts
      // Corrected order: [WIN RATE, BAN RATE, PICK RATE]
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
          if (!name || name.length < 2 || name.length > 24) continue;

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

    debug.mlbbggMeta[lane] = { tableCount: result.tableCount, pageTitle: result.pageTitle };

    let added = 0;
    for (const r of result.rows) {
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
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    debug.mlbbggStatuses[lane] = resp ? resp.status() : null;

    await page.waitForTimeout(2000);
    await parseCurrentDom();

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
      await page.waitForTimeout(800);
      const added = await parseCurrentDom();
      if (added === 0) break;
    }

    return Object.values(dedup);
  } catch (err) {
    errors.push(`mlbb.gg ${lane} failed: ${err.message}`);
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
  const debug = { mlbbggStatuses: {}, mlbbggMeta: {} };

  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    official = await scrapeOfficialMLBB(browser, errors, debug);
    if (!official.length) {
      errors.push('mobilelegends.com/rank returned 0 heroes');
    }

    for (const { lane, url } of MLBBGG_PRO_LANES) {
      ggResults[lane] = await scrapeMLBBGGProLane(browser, lane, url, errors, debug);
    }
    const ggTotalCheck = Object.values(ggResults).reduce((s, a) => s + a.length, 0);
    if (!ggTotalCheck) {
      errors.push('mlbb.gg returned 0 heroes');
    }
  } catch (err) {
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
      const prev = merged[k].mlbbgg;
      if (!prev || (item.pickRate ?? 0) >= (prev.pickRate ?? 0)) {
        merged[k].mlbbgg = {
          lane,
          tier: item.tier,
          winRate: item.winRate,
          banRate: item.banRate,
          pickRate: item.pickRate,
        };
        if (item.tier) merged[k].tier = item.tier;
      }
    }
  }

  // Apply the 65% mlbb.gg / 35% official MLBB blend to every merged hero
  for (const hero of Object.values(merged)) {
    const gg = hero.mlbbgg;
    const off = hero.official;
    hero.winRate = blendMetric(gg?.winRate, off?.winRate);
    hero.pickRate = blendMetric(gg?.pickRate, off?.pickRate);
    hero.banRate = blendMetric(gg?.banRate, off?.banRate);
    hero.blendWeights = { mlbbgg: MLBBGG_WEIGHT, official: OFFICIAL_WEIGHT };
  }

  return {
    updatedAt: new Date().toISOString(),
    weights: { mlbbgg: MLBBGG_WEIGHT, official: OFFICIAL_WEIGHT },
    sources: {
      officialCount: official.length,
      mlbbggProTotal: ggTotal,
      mlbbggByLane: Object.fromEntries(
        Object.entries(ggResults).map(([lane, arr]) => [lane, arr.length])
      ),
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
  console.log(`MLBB Draft Coach v8 (exact table columns + 65/35 blend) running on port ${PORT}`);
});
