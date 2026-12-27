import express from 'express';
import cors from 'cors';
import fs from 'fs';
import zlib from 'zlib';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CACHE_FILE = path.join(__dirname, 'meta-cache.json');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
// The page is one large file: compress it once at startup.
const pageGz = zlib.gzipSync(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'public', 'index.html')), { level: 9 });
app.get(['/', '/index.html'], (req, res, next) => {
  if (!req.acceptsEncodings('gzip')) return next();
  res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Cache-Control': 'no-cache' }).send(pageGz);
});
app.use(express.static('public'));

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const PRO_WEIGHT = 0.65;
const RANK_WEIGHT = 0.35;
const COUNTER_CONCURRENCY = 3;
const MAX_COUNTERS_PER_HERO = 6;
const MAX_SYNERGIES_PER_HERO = 6;
const META_COOLDOWN_MS = 15 * 60 * 1000;
const COUNTER_COOLDOWN_MS = 30 * 60 * 1000;
const STALE_CHECK_MS = 15 * 60 * 1000;
const MIN_HEROES_FIRST = 60;   // smallest result accepted when there is no cache yet
const MIN_KEEP_RATIO = 0.8;    // a new result must keep at least this share of the last one

const cache = { data: null, updatedAt: 0 };
const counterCache = {
  byHero: {},        // normName -> { name, heroId, url, counters: string[], details: object[], updatedAt }
  progress: { done: 0, total: 0, running: false, lastUpdated: null, errors: [] },
};
const synergyCache = {
  byHero: {},        // normName -> { name, heroId, url, synergies: string[], details: object[], updatedAt }
};
let syncInProgress = null;
let counterSyncInProgress = null;
let lastMetaAttemptAt = 0;
let lastCounterAttemptAt = 0;

function loadCacheFromDisk() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
    if (raw && raw.data && Array.isArray(raw.data.heroes) && raw.data.heroes.length > 0) {
      cache.data = raw.data;
      cache.updatedAt = raw.updatedAt || Date.now();
    }
    if (raw && raw.counters) counterCache.byHero = raw.counters;
    if (raw && raw.synergies) synergyCache.byHero = raw.synergies;
    console.log(`Loaded persisted cache from disk (${cache.data?.heroes?.length || 0} heroes, updatedAt: ${cache.data?.updatedAt || 'n/a'})`);
  } catch (err) {
    console.warn('Failed to load meta-cache.json:', err.message);
  }
}

function saveCacheToDisk() {
  try {
    const payload = {
      updatedAt: cache.updatedAt,
      data: cache.data,
      counters: counterCache.byHero,
      synergies: synergyCache.byHero,
    };
    fs.writeFileSync(CACHE_FILE, JSON.stringify(payload), 'utf-8');
  } catch (err) {
    console.warn('Failed to save meta-cache.json:', err.message);
  }
}

loadCacheFromDisk();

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
 * Also captures each hero's numeric ID / URL (/heroes/<id>) for live counter scraping.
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
      const extractHeroLink = (el) => {
        if (!el) return { heroId: null, heroUrl: null };
        const a = el.matches?.('a[href*="/heroes/"]') ? el : el.querySelector?.('a[href*="/heroes/"]');
        if (!a) return { heroId: null, heroUrl: null };
        const href = a.getAttribute('href') || '';
        const m = href.match(/\/heroes\/(\d+)/);
        if (!m) return { heroId: null, heroUrl: null };
        return { heroId: m[1], heroUrl: `https://mlbb.gg/heroes/${m[1]}` };
      };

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

          const linkInfo = extractHeroLink(heroCell);
          const rowLinkInfo = linkInfo.heroId ? linkInfo : extractHeroLink(tr);

          out.push({
            name,
            heroId: rowLinkInfo.heroId,
            heroUrl: rowLinkInfo.heroUrl,
            lane: laneName,
            tier: tierMatch ? tierMatch[1] : null,
            winRate,
            banRate,
            pickRate,
          });
        }
      }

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

          const { heroId, heroUrl } = extractHeroLink(el);

          out.push({
            name,
            heroId,
            heroUrl,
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
      } else if (!dedup[k].heroId && r.heroId) {
        dedup[k].heroId = r.heroId;
        dedup[k].heroUrl = r.heroUrl;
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

/**
 * Scrapes a hero's counters from:
 *   https://mlbb.gg/heroes/<id>?rank_filter=pro&tab=counters&source=pro
 * Parses cards shaped like:
 *   Dyrroth | Fighter | #1 Moderate counter | Freya: about 3.9 fewer wins per 100 games
 */
async function scrapeHeroCounters(browser, heroName, heroId) {
  const url = `https://mlbb.gg/heroes/${heroId}?rank_filter=pro&tab=counters&source=pro`;
  const page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  });

  try {
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(1800);

    // Ensure "Counters" tab is active and try selecting "Pro data" if present and available
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('button, a, [role="tab"]'));
      const countersTab = buttons.find((el) => (el.innerText || '').trim().toLowerCase() === 'counters');
      if (countersTab) countersTab.click();
      const proBtn = buttons.find((el) => {
        const t = (el.innerText || '').trim().toLowerCase();
        return t === 'pro data' && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
      });
      if (proBtn) proBtn.click();
    }).catch(() => {});

    await page.waitForTimeout(800);

    const parsed = await page.evaluate(({ selfName, maxCount }) => {
      const results = [];
      const seen = new Set();
      const selfNorm = (selfName || '').toLowerCase().replace(/[^a-z0-9]/g, '');

      const allEls = Array.from(document.querySelectorAll('div, article, li, a'));
      const cardCandidates = allEls.filter((el) => {
        const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 360 || txt.length < 18) return false;
        return /#\d+\s+(Strong|Moderate|Light|Soft|Hard|Slight)?\s*counter/i.test(txt);
      });

      const leafCards = cardCandidates.filter((el) =>
        !cardCandidates.some((other) => other !== el && el.contains(other))
      );

      for (const card of leafCards) {
        const rawLines = (card.innerText || '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const fullText = rawLines.join(' ');

        const rankMatch = fullText.match(/#(\d+)/);
        const rank = rankMatch ? parseInt(rankMatch[1], 10) : null;
        const labelMatch = fullText.match(/((?:Strong|Moderate|Light|Soft|Hard|Slight)?\s*counter)/i);
        const strength = labelMatch ? labelMatch[1].trim() : null;
        const impactMatch = fullText.match(/([0-9]+(?:\.[0-9]+)?\s+fewer wins[^.]*)/i);
        const impact = impactMatch ? impactMatch[1].trim() : null;

        let cname = '';
        const link = card.querySelector('a[href*="/heroes/"]');
        if (link) {
          cname = (link.getAttribute('title') || link.innerText || '').split('\n')[0].trim();
        }
        if (!cname) {
          const img = card.querySelector('img[alt]');
          if (img) cname = (img.getAttribute('alt') || '').trim();
        }
        if (!cname && rawLines.length > 0) {
          cname = rawLines[0];
        }
        cname = cname.replace(/^#\d+\s*/, '').replace(/\s+(Fighter|Mage|Tank|Assassin|Marksman|Support).*$/i, '').trim();
        if (!cname || cname.length < 2 || cname.length > 28) continue;

        const cNorm = cname.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!cNorm || cNorm === selfNorm || seen.has(cNorm)) continue;
        seen.add(cNorm);

        results.push({ name: cname, rank, strength, impact });
        if (results.length >= maxCount) break;
      }

      results.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
      return results;
    }, { selfName: heroName, maxCount: MAX_COUNTERS_PER_HERO });

    return {
      name: heroName,
      heroId,
      url,
      counters: parsed.map((p) => p.name),
      details: parsed,
      updatedAt: new Date().toISOString(),
    };
  } finally {
    await page.close().catch(() => {});
  }
}


/**
 * Scrapes a hero's synergies from:
 *   https://mlbb.gg/heroes/<id>?rank_filter=pro&tab=synergy&source=pro
 */
async function scrapeHeroSynergies(browser, heroName, heroId) {
  const url = `https://mlbb.gg/heroes/${heroId}?rank_filter=pro&tab=synergy&source=pro`;
  const page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  });

  try {
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(1800);

    // Ensure "Synergy" tab is active and try selecting "Pro data" if present and available
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('button, a, [role="tab"]'));
      const synTab = buttons.find((el) => {
        const t = (el.innerText || '').trim().toLowerCase();
        return t === 'synergy' || t === 'synergies';
      });
      if (synTab) synTab.click();
      const proBtn = buttons.find((el) => {
        const t = (el.innerText || '').trim().toLowerCase();
        return t === 'pro data' && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
      });
      if (proBtn) proBtn.click();
    }).catch(() => {});

    await page.waitForTimeout(800);

    const parsed = await page.evaluate(({ selfName, maxCount }) => {
      const results = [];
      const seen = new Set();
      const selfNorm = (selfName || '').toLowerCase().replace(/[^a-z0-9]/g, '');

      const allEls = Array.from(document.querySelectorAll('div, article, li, a'));
      const cardCandidates = allEls.filter((el) => {
        const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 360 || txt.length < 18) return false;
        return /#\d+\s+(?:Strong|Moderate|Light|Soft|Hard|Slight|Great|Good)?\s*(?:synergy|pair|duo)/i.test(txt)
          || /more wins per 100 games/i.test(txt)
          || /synergy/i.test(txt) && /#\d+/.test(txt);
      });

      const leafCards = cardCandidates.filter((el) =>
        !cardCandidates.some((other) => other !== el && el.contains(other))
      );

      for (const card of leafCards) {
        const rawLines = (card.innerText || '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const fullText = rawLines.join(' ');

        const rankMatch = fullText.match(/#(\d+)/);
        const rank = rankMatch ? parseInt(rankMatch[1], 10) : null;
        const labelMatch = fullText.match(/((?:Strong|Moderate|Light|Soft|Hard|Slight|Great|Good)?\s*(?:synergy|pair|duo))/i);
        const strength = labelMatch ? labelMatch[1].trim() : null;
        const impactMatch = fullText.match(/([0-9]+(?:\.[0-9]+)?\s+more wins[^.]*)/i);
        const impact = impactMatch ? impactMatch[1].trim() : null;

        let sname = '';
        const link = card.querySelector('a[href*="/heroes/"]');
        if (link) {
          sname = (link.getAttribute('title') || link.innerText || '').split('\n')[0].trim();
        }
        if (!sname) {
          const img = card.querySelector('img[alt]');
          if (img) sname = (img.getAttribute('alt') || '').trim();
        }
        if (!sname && rawLines.length > 0) {
          sname = rawLines[0];
        }
        sname = sname.replace(/^#\d+\s*/, '').replace(/\s+(Fighter|Mage|Tank|Assassin|Marksman|Support).*$/i, '').trim();
        if (!sname || sname.length < 2 || sname.length > 28) continue;

        const sNorm = sname.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!sNorm || sNorm === selfNorm || seen.has(sNorm)) continue;
        seen.add(sNorm);

        results.push({ name: sname, rank, strength, impact });
        if (results.length >= maxCount) break;
      }

      results.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
      return results;
    }, { selfName: heroName, maxCount: MAX_SYNERGIES_PER_HERO });

    return {
      name: heroName,
      heroId,
      url,
      synergies: parsed.map((p) => p.name),
      details: parsed,
      updatedAt: new Date().toISOString(),
    };
  } finally {
    await page.close().catch(() => {});
  }
}

/**
 * Fallback discovery: if lane tables didn't include /heroes/<id> links,
 * scrape https://mlbb.gg/heroes once to map hero names -> numeric hero IDs.
 */
async function discoverHeroIds(browser, existingMap) {
  const page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  });
  try {
    await page.goto('https://mlbb.gg/heroes', { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(2000);
    const links = await page.evaluate(() => {
      const out = [];
      for (const a of document.querySelectorAll('a[href*="/heroes/"]')) {
        const href = a.getAttribute('href') || '';
        const m = href.match(/\/heroes\/(\d+)/);
        if (!m) continue;
        let name = (a.getAttribute('title') || a.innerText || '').split('\n')[0].trim();
        if (!name) {
          const img = a.querySelector('img[alt]');
          if (img) name = img.getAttribute('alt').trim();
        }
        name = name.replace(/\s+(Fighter|Mage|Tank|Assassin|Marksman|Support).*$/i, '').trim();
        if (name && name.length >= 2 && name.length <= 28) {
          out.push({ name, heroId: m[1] });
        }
      }
      return out;
    });
    for (const { name, heroId } of links) {
      const k = normName(name);
      if (k && !existingMap[k]) {
        existingMap[k] = { name, heroId };
      }
    }
  } catch {
    // non-fatal
  } finally {
    await page.close().catch(() => {});
  }
  return existingMap;
}

/**
 * Background worker to scrape counters for all heroes from mlbb.gg.
 */
function startCounterSync(heroIdEntries) {
  if (counterSyncInProgress) return counterSyncInProgress;
  lastCounterAttemptAt = Date.now();

  counterSyncInProgress = (async () => {
    const queue = heroIdEntries.filter((h) => h && h.heroId);
    counterCache.progress = {
      done: 0,
      total: queue.length,
      running: true,
      lastUpdated: new Date().toISOString(),
      errors: [],
    };

    let browser;
    try {
      browser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });

      if (queue.length < 50) {
        const map = {};
        for (const h of queue) map[normName(h.name)] = h;
        await discoverHeroIds(browser, map);
        queue.length = 0;
        queue.push(...Object.values(map));
        counterCache.progress.total = queue.length;
      }

      let idx = 0;
      const worker = async () => {
        while (idx < queue.length) {
          const current = queue[idx++];
          const key = normName(current.name);
          try {
            const res = await scrapeHeroCounters(browser, current.name, current.heroId);
            if (res.counters.length > 0) {
              counterCache.byHero[key] = res;
              if (cache.data && Array.isArray(cache.data.heroes)) {
                const target = cache.data.heroes.find((h) => normName(h.name) === key);
                if (target) {
                  target.counters = res.counters;
                  target.counterDetails = res.details;
                }
              }
            }
            const synRes = await scrapeHeroSynergies(browser, current.name, current.heroId);
            if (synRes.synergies.length > 0) {
              synergyCache.byHero[key] = synRes;
              if (cache.data && Array.isArray(cache.data.heroes)) {
                const target = cache.data.heroes.find((h) => normName(h.name) === key);
                if (target) {
                  target.synergies = synRes.synergies;
                  target.synergyDetails = synRes.details;
                }
              }
            }
          } catch (err) {
            counterCache.progress.errors.push(`${current.name} (#${current.heroId}): ${err.message}`);
          } finally {
            counterCache.progress.done++;
            counterCache.progress.lastUpdated = new Date().toISOString();
          }
        }
      };

      const workers = Array.from({ length: Math.min(COUNTER_CONCURRENCY, queue.length || 1) }, () => worker());
      await Promise.all(workers);
    } catch (err) {
      counterCache.progress.errors.push(`Counter browser error: ${err.message}`);
    } finally {
      if (browser) await browser.close().catch(() => {});
      counterCache.progress.running = false;
      counterCache.progress.lastUpdated = new Date().toISOString();
      saveCacheToDisk();
      counterSyncInProgress = null;
    }
  })();

  return counterSyncInProgress;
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
  const heroIds = {};

  const ensureHero = (name) => {
    const k = normName(name);
    if (!merged[k]) {
      merged[k] = {
        name,
        heroId: null,
        pro: null,
        rank: null,
        winRate: null,
        banRate: null,
        pickRate: null,
        tier: null,
        counters: counterCache.byHero[k]?.counters || [],
        counterDetails: counterCache.byHero[k]?.details || [],
        synergies: synergyCache.byHero[k]?.synergies || [],
        synergyDetails: synergyCache.byHero[k]?.details || [],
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
      if (item.heroId && !hero.heroId) {
        hero.heroId = item.heroId;
        heroIds[normName(item.name)] = { name: item.name, heroId: item.heroId };
      }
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
      if (item.heroId && !hero.heroId) {
        hero.heroId = item.heroId;
        heroIds[normName(item.name)] = { name: item.name, heroId: item.heroId };
      }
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
        if (!hero.tier && item.tier) hero.tier = item.tier;
      }
    }
  }

  if (proTotal === 0) errors.push('mlbb.gg Pro returned 0 heroes');
  if (rankTotal === 0) errors.push('mlbb.gg Mythic Rank returned 0 heroes');

  for (const hero of Object.values(merged)) {
    hero.winRate = blendMetric(hero.pro?.winRate, hero.rank?.winRate);
    hero.pickRate = blendMetric(hero.pro?.pickRate, hero.rank?.pickRate);
    hero.banRate = blendMetric(hero.pro?.banRate, hero.rank?.banRate);
    hero.blendWeights = { pro: PRO_WEIGHT, rank: RANK_WEIGHT };
  }

  if (Object.keys(heroIds).length > 0 && !counterSyncInProgress) {
    startCounterSync(Object.values(heroIds));
  }

  return {
    updatedAt: new Date().toISOString(),
    weights: { pro: PRO_WEIGHT, rank: RANK_WEIGHT },
    sources: {
      uniqueHeroes: Object.keys(merged).length,
      proTotal,
      rankTotal,
      heroIdsFound: Object.keys(heroIds).length,
      countersCached: Object.keys(counterCache.byHero).length,
      synergiesCached: Object.keys(synergyCache.byHero).length,
      proByLane: Object.fromEntries(Object.entries(proResults).map(([l, a]) => [l, a.length])),
      rankByLane: Object.fromEntries(Object.entries(rankResults).map(([l, a]) => [l, a.length])),
    },
    countersProgress: counterCache.progress,
    debug,
    errors,
    heroes: Object.values(merged),
  };
}

function isStale() {
  return !cache.data || Date.now() - cache.updatedAt > CACHE_TTL_MS;
}

/**
 * The only way to start a stats scrape. Only one browser job runs at a time,
 * and attempts (successful or not) are spaced by a cooldown.
 */
function requestMetaSync() {
  if (syncInProgress) return { promise: syncInProgress };
  if (counterSyncInProgress) return { skipped: 'busy' };
  if (Date.now() - lastMetaAttemptAt < META_COOLDOWN_MS) return { skipped: 'cooldown' };

  lastMetaAttemptAt = Date.now();
  syncInProgress = buildMergedMeta()
    .then((data) => {
      const last = cache.data?.heroes;
      const withStats = (list) => list.filter((h) => h.winRate != null).length;
      const tooSmall = last
        ? data.heroes.length < last.length * MIN_KEEP_RATIO || withStats(data.heroes) < withStats(last) * MIN_KEEP_RATIO
        : data.heroes.length < MIN_HEROES_FIRST;
      if (tooSmall) {
        console.warn(`Rejected scrape: ${data.heroes.length} heroes (previous: ${last?.length ?? 'none'})`);
        return null;
      }
      cache.data = data;
      cache.updatedAt = Date.now();
      saveCacheToDisk();
      return data;
    })
    .catch((err) => {
      console.warn('Meta sync failed:', err.message);
      return null;
    })
    .finally(() => {
      syncInProgress = null;
    });
  return { promise: syncInProgress };
}

app.get('/api/meta', async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  const job = forceRefresh || isStale() ? requestMetaSync() : {};
  const cached = (extra) => ({ cached: true, ...cache.data, countersProgress: counterCache.progress, ...extra });

  // With a cache, only an explicit Sync waits; otherwise reply now and refresh in the background.
  if (cache.data && !forceRefresh) return res.json(cached({ refreshing: Boolean(job.promise) }));

  const data = job.promise ? await job.promise : null;
  if (data && data.heroes.length > 0) return res.json({ cached: false, ...data });
  if (cache.data) return res.json(cached({ skipped: job.skipped, refreshFailed: Boolean(job.promise) }));
  res.status(503).json({ error: 'No stats available yet', skipped: job.skipped, heroes: [] });
});

app.get('/api/counters', (req, res) => {
  const coolingDown = Date.now() - lastCounterAttemptAt < COUNTER_COOLDOWN_MS;
  if (req.query.refresh === 'true' && cache.data && !syncInProgress && !counterSyncInProgress && !coolingDown) {
    const entries = cache.data.heroes
      .filter((h) => h.heroId)
      .map((h) => ({ name: h.name, heroId: h.heroId }));
    startCounterSync(entries);
  }
  res.json({
    progress: counterCache.progress,
    count: Object.keys(counterCache.byHero).length,
    synergyCount: Object.keys(synergyCache.byHero).length,
    counters: counterCache.byHero,
    synergies: synergyCache.byHero,
  });
});

app.get('/api/synergies', (req, res) => {
  res.json({
    progress: counterCache.progress,
    count: Object.keys(synergyCache.byHero).length,
    synergies: synergyCache.byHero,
  });
});

// --- SHARED TEAM SETTINGS (comfort + pinned comp), the same on every phone ---
// Uses a free Upstash Redis database when its two variables are set. Otherwise a file, which only
// survives restarts if DATA_DIR points at a persistent disk.
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const TEAM_KEY = 'kodigo:team';
const TEAM_FILE = path.join(process.env.DATA_DIR || '.', 'team-data.json');

async function redis(...cmd) {
  const res = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}` },
    body: JSON.stringify(cmd),
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error(`Redis ${res.status}`);
  return (await res.json()).result;
}

const teamStore = REDIS_URL && REDIS_TOKEN ? {
  durable: true,
  async all() {
    const flat = (await redis('HGETALL', TEAM_KEY)) || [];
    const out = {};
    for (let i = 0; i < flat.length; i += 2) out[flat[i]] = flat[i + 1];
    return out;
  },
  claim: async () => (await redis('HSETNX', TEAM_KEY, 'init', '1')) === 1,
  set: (field, value) => redis('HSET', TEAM_KEY, field, value),
  del: field => redis('HDEL', TEAM_KEY, field)
} : {
  durable: Boolean(process.env.DATA_DIR),
  async all() {
    try { return JSON.parse(fs.readFileSync(TEAM_FILE, 'utf-8')); }
    catch (err) { if (err.code === 'ENOENT') return {}; throw err; }
  },
  async claim() {
    const data = await this.all();
    if (data.init) return false;
    await this.set('init', '1');
    return true;
  },
  async set(field, value) { const data = await this.all(); data[field] = value; fs.writeFileSync(TEAM_FILE, JSON.stringify(data)); },
  async del(field) { const data = await this.all(); delete data[field]; fs.writeFileSync(TEAM_FILE, JSON.stringify(data)); }
};

app.get('/api/team', async (req, res) => {
  try {
    const data = await teamStore.all();
    const comfort = {};
    for (const [field, value] of Object.entries(data)) if (field.startsWith('c:')) comfort[field.slice(2)] = Number(value);
    res.set('Cache-Control', 'no-store').json({ initialized: Boolean(data.init), durable: teamStore.durable, comfort, pinned: data.pinned || null });
  } catch (err) {
    console.error('Team settings read failed:', err.message);
    res.status(503).json({ error: 'unavailable' });
  }
});

app.post('/api/team', express.json({ limit: '20kb' }), async (req, res) => {
  try {
    const { seed, comfort = {}, pinned } = req.body || {};
    // A seed only fills an empty store, so an old phone can't overwrite newer settings.
    const first = await teamStore.claim();
    if (seed && !first) return res.json({ ok: true, ignored: true });
    for (const [key, level] of Object.entries(comfort).slice(0, 200)) {
      if (!/^(EXP|Jungle|Mid|Gold|Roam):[A-Za-z .'&-]{2,30}$/.test(key) || ![1, 2, 3].includes(level)) continue;
      if (level === 2) await teamStore.del(`c:${key}`);
      else await teamStore.set(`c:${key}`, String(level));
    }
    if (pinned === null) await teamStore.del('pinned');
    else if (typeof pinned === 'string' && /^[a-z0-9]{1,30}$/.test(pinned)) await teamStore.set('pinned', pinned);
    res.json({ ok: true });
  } catch (err) {
    console.error('Team settings save failed:', err.message);
    res.status(503).json({ error: 'unavailable' });
  }
});

app.get('/health', (_req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`Kodigo ni Shein v69 (meta-first Trifecta scoring: Meta + Counter + Nuance) running on port ${PORT}`);
  // Auto-refresh: at startup and then periodically, whenever the cache is older than CACHE_TTL_MS.
  const refreshIfStale = () => { if (isStale()) requestMetaSync(); };
  refreshIfStale();
  setInterval(refreshIfStale, STALE_CHECK_MS);
});
