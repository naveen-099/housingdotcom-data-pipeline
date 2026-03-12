/**
 * PropSync — 99acres.com Scraper + RE Projects API Submitter
 *
 * Install: npm install puppeteer
 * Usage:
 *   node scraper-puppeteer.js --dry-run    # scrape + print payload, no POST
 *   node scraper-puppeteer.js              # scrape + POST to API
 *   node scraper-puppeteer.js --debug      # also save HTML to debug/
 */

const fs    = require('fs');
const path  = require('path');
const http  = require('http');
const https = require('https');

// ─────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────
const CONFIG = {
  scrapeUrl: 'https://www.99acres.com/search/property/buy/bangalore?city=20&preference=S&area_unit=1&res_com=R',
  maxPages: 1,
  limit: 5,   // only take top N properties
  apiUrl: 'http://11.11.11.11:8093/api/re/projects',
  api: {
    constructionStatusid: 5,
    developerId: 1,
    projectTypeId: 1,
    defaultZone: 'East',
    defaultCity: 'Bengaluru',
    amenityIds: [5, 6],
  },
  outputFile: path.join(__dirname, 'scraped.json'),
};

const log = {
  info:    (m) => console.log(`\x1b[36m[INFO]\x1b[0m  ${m}`),
  success: (m) => console.log(`\x1b[32m[OK]\x1b[0m    ${m}`),
  warn:    (m) => console.log(`\x1b[33m[WARN]\x1b[0m  ${m}`),
  error:   (m) => console.log(`\x1b[31m[ERR]\x1b[0m   ${m}`),
  data:    (m) => console.log(`\x1b[35m[DATA]\x1b[0m  ${m}`),
  step:    (m) => console.log(`\n\x1b[1m${m}\x1b[0m`),
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Download image from URL → returns Buffer
function downloadImage(url) {
  return new Promise((resolve) => {
    if (!url || !url.startsWith('http')) return resolve(null);
    const lib = url.startsWith('https') ? https : http;
    const req = lib.get(url, { timeout: 10000, headers: { 'User-Agent': 'Mozilla/5.0' } }, res => {
      if (res.statusCode !== 200) return resolve(null);
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

// Get content-type from URL extension
function mimeType(url = '') {
  if (url.includes('.png'))  return 'image/png';
  if (url.includes('.webp')) return 'image/webp';
  if (url.includes('.gif'))  return 'image/gif';
  return 'image/jpeg';
}

// 1x1 white JPEG as placeholder when no image available
function getPlaceholderImage() {
  // Minimal valid JPEG bytes (1x1 white pixel)
  const jpeg1x1 = Buffer.from(
    'ffd8ffe000104a46494600010100000100010000ffdb004300080606070605080707070909080a0c140d0c0b0b0c1912130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432ffdb0043010909090c0b0c180d0d1832211c213232323232323232323232323232323232323232323232323232323232323232323232323232323232323232323232323232ffc0001108000100010301110002110103110111003ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a929394959697989a0a0b0c0d0e0f101112131415161718191a2526272829303132333435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999affc4001f0100030101010101010101010000000000000102030405060708090a0bffc400b5110002010204040304070504040001027700010203110405213106124151076171132232810814422391a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a9293949596979899ffda000c03010002110311003f00fbe68a28003ffd9',
    'hex'
  );
  return [{
    fieldName: 'images[0].file',
    fileName:  'property.jpg',
    mimeType:  'image/jpeg',
    buffer:    jpeg1x1,
  }];
}

let reraCounter = 1000;
function genRera() {
  return `PRM/KA/RERA/1251/308/PR/220123/${String(++reraCounter).padStart(6, '0')}`;
}

// Clean a scraped RERA number — if it looks malformed, generate a fresh one
function cleanRera(raw = '') {
  raw = raw.trim();
  // Valid format: PRM/KA/RERA/... or KA/RERA/... at minimum
  if (/^(PRM\/)?KA\/RERA\//i.test(raw)) return raw;
  // Starts with / — prepend prefix
  if (raw.startsWith('/')) return `PRM/KA/RERA${raw}`;
  // Too short or garbage
  if (raw.length < 8) return genRera();
  return raw;
}

function parsePrice(text = '') {
  text = text.replace(/,/g, '').trim();
  const nums = [...text.matchAll(/[\d.]+/g)].map(m => parseFloat(m[0]));
  if (!nums.length) return { priceMin: 0.85, priceMax: 1.20 };
  const isCr = /cr/i.test(text);
  const isL  = /l(?:ac|akh)?/i.test(text);
  let min = nums[0], max = nums[nums.length - 1];
  if (isL && !isCr) { min = +(min / 100).toFixed(2); max = +(max / 100).toFixed(2); }
  if (isL && isCr && nums.length >= 2) { min = +(nums[0] / 100).toFixed(2); max = nums[1]; }
  if (min > max) [min, max] = [max, min];
  if (min === max) max = +(min * 1.15).toFixed(2);
  return { priceMin: min || 0.85, priceMax: max || 1.20 };
}

function getZone(area = '') {
  if (/whitefield|mahadevapura|kr puram|marathahalli|indiranagar|koramangala|hsr|sarjapur|outer ring|varthur|kengeri/i.test(area)) return 'East';
  if (/hebbal|yelahanka|devanahalli|airport|bellary/i.test(area)) return 'North';
  if (/bannerghatta|electronic city|jp nagar|jayanagar|btm|begur/i.test(area)) return 'South';
  if (/rajajinagar|malleshwaram|yeshwanthpur|tumkur|peenya/i.test(area)) return 'West';
  return CONFIG.api.defaultZone;
}

// Extract locality from URL slug by removing project name words
// e.g. slug="sumadhura-solace-marathahalli", name="Sumadhura Solace" → "Marathahalli"
function localityFromSlug(slug, projectName) {
  const projectSlug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  // Remove project name slug from beginning or end
  let locality = slug
    .replace(new RegExp('^' + projectSlug + '-?', 'i'), '')
    .replace(new RegExp('-?' + projectSlug + '$', 'i'), '')
    .replace(/^-+|-+$/g, '');
  if (locality.length < 3) return '';
  return locality.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

// ─────────────────────────────────────────────
// EXTRACT FROM PAGE (inside Puppeteer)
// ─────────────────────────────────────────────
async function extractFromPage(page, pageNum, debugMode) {
  await sleep(4000);

  // Scroll slowly to trigger lazy-loaded images
  await page.evaluate(async () => {
    await new Promise(resolve => {
      let y = 0;
      const t = setInterval(() => {
        window.scrollBy(0, 400);
        y += 400;
        if (y >= Math.max(document.body.scrollHeight, 5000)) { clearInterval(t); resolve(); }
      }, 400); // slower scroll = more time for images to load
    });
  });

  // Wait extra for imagecdn images to populate data-src → src
  await sleep(3000);

  // Trigger IntersectionObserver-based lazy loaders
  await page.evaluate(() => {
    document.querySelectorAll('img[data-src]').forEach(img => {
      img.src = img.getAttribute('data-src');
    });
    document.querySelectorAll('source[data-srcset]').forEach(src => {
      src.srcset = src.getAttribute('data-srcset');
    });
  });

  await sleep(1000);

  if (debugMode) {
    const dir = path.join(__dirname, 'debug');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    const html = await page.content();
    fs.writeFileSync(path.join(dir, `page-${pageNum}.html`), html);
    log.info(`HTML saved → debug/page-${pageNum}.html`);
  }

  return await page.evaluate(() => {
    const results = [];

    // Confirmed selector from diagnose: data-label="GROUPED_PROJECT_TUPLE.N"
    const cards = document.querySelectorAll('[data-label^="GROUPED_PROJECT_TUPLE"]');

    cards.forEach(card => {
      try {
        const text = card.innerText || '';

        // ── Name: from anchor title attr (most reliable on 99acres) ──
        const anchors = card.querySelectorAll('a[href*="99acres"][title]');
        let name = '';
        let href = '';
        for (const a of anchors) {
          const t = (a.getAttribute('title') || '').trim();
          // Skip locality/overview links, keep project links
          if (t && !t.includes('Overview') && t.length > 3 && t.length < 120) {
            name = t;
            href = a.getAttribute('href') || '';
            break;
          }
        }
        // Fallback to innerText of heading
        if (!name) {
          const h = card.querySelector('h2, h3, [class*="title"], [class*="Title"]');
          name = h?.innerText?.trim() || '';
        }
        if (!name || name.length < 3) return;

        // ── Locality: from anchor title "ProjectName, Locality, City" format ──
        let locality = '';
        // Try title split: "KNS Sampada, Kengeri, Bangalore"
        const anchorTitle = card.querySelector('a[href*="99acres"][title]')?.getAttribute('title') || '';
        const titleParts = anchorTitle.split(',').map(s => s.trim());
        if (titleParts.length >= 2) {
          const candidate = titleParts[1];
          // Make sure it's not the city name itself
          if (candidate && !/^bang|^beng/i.test(candidate)) {
            locality = candidate;
          }
        }

        // Fallback: extract from href slug, stripping project name
        if (!locality && href) {
          const slugMatch = href.match(/\/([a-z0-9-]+)-(?:bangalore|bengaluru)/i);
          if (slugMatch) {
            const projectSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
            let loc = slugMatch[1]
              .replace(new RegExp('^' + projectSlug + '-?', 'i'), '')
              .replace(new RegExp('-?' + projectSlug + '$', 'i'), '')
              .replace(/^-+|-+$/g, '');
            if (loc.length >= 3) {
              locality = loc.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
            }
          }
        }

        // Fallback: locality DOM element
        if (!locality) {
          const locEl = card.querySelector([
            '[class*="localityName"]', '[class*="locality"]',
            '[class*="location"]', '[class*="address"]', '[class*="subTitle"]',
          ].join(','));
          const locText = locEl?.innerText?.trim().split(/[,\n]/)[0].trim() || '';
          if (locText && !/^bang|^beng/i.test(locText)) locality = locText;
        }

        // ── Price from config cards ──
        const configCards = card.querySelectorAll('[class*="configs__configCard"], [class*="configCard"]');
        const bhkSet = new Set();
        const priceTexts = [];

        configCards.forEach(cfg => {
          const t = cfg.innerText || '';
          const bhkM = t.match(/(\d)\s*BHK/i);
          if (bhkM) bhkSet.add(parseInt(bhkM[1]));
          const priceM = t.match(/₹[\s\d.,]+(?:Cr|L|Lac|Lakh)/i);
          if (priceM) priceTexts.push(priceM[0]);
        });

        // Fallback BHK/price from full card text
        if (bhkSet.size === 0) {
          (text.match(/(\d)\s*BHK/gi) || []).forEach(b => bhkSet.add(parseInt(b)));
        }
        if (priceTexts.length === 0) {
          const pm = text.match(/₹[\s\d.,]+(?:Cr|L|Lac|Lakh)/gi);
          if (pm) priceTexts.push(...pm.slice(0, 2));
        }

        // ── Size ──
        const sizeM = text.match(/([\d,]+)\s*(?:sq\.?\s*ft|sqft)/i);
        const sizeSqft = sizeM ? parseInt(sizeM[1].replace(/,/g, '')) : 0;

        // ── RERA ──
        const reraM = text.match(/(?:RERA\s*(?:No\.?|Number|#|:)?\s*)([A-Z0-9/]{8,40})/i);
        const reraId = reraM ? reraM[1].trim() : '';

        // ── Developer ──
        const devEl = card.querySelector([
          '[class*="developerName"]', '[class*="developer"]',
          '[class*="builderName"]',  '[class*="builder"]',
          '[class*="agentName"]',
        ].join(','));
        const developer = devEl?.innerText?.trim().split('\n')[0] || '';

        // ── Image URL ──
        // 99acres lazy-loads images — real photos are on imagecdn.99acres.com
        // They use data-src or src, sometimes inside a picture/source tag
        let imageUrl = '';

        // Priority 1: <source> tags with imagecdn (highest quality)
        const sources = card.querySelectorAll('source[srcset*="imagecdn"], source[data-srcset*="imagecdn"]');
        for (const src of sources) {
          const url = src.getAttribute('srcset') || src.getAttribute('data-srcset') || '';
          // Take the first URL from srcset (may be comma-separated)
          const first = url.split(',')[0].trim().split(' ')[0];
          if (first && first.startsWith('http')) { imageUrl = first; break; }
        }

        // Priority 2: <img> with imagecdn in src or data-src
        if (!imageUrl) {
          const imgs = card.querySelectorAll('img');
          for (const img of imgs) {
            const src     = img.getAttribute('src') || '';
            const dataSrc = img.getAttribute('data-src') || '';
            const url = dataSrc || src;
            if (url.includes('imagecdn.99acres.com') || url.includes('media') && url.includes('99acres')) {
              imageUrl = url;
              break;
            }
          }
        }

        // Priority 3: any img that isn't a logo/icon/rera
        if (!imageUrl) {
          const imgs = card.querySelectorAll('img');
          for (const img of imgs) {
            const src = img.getAttribute('data-src') || img.getAttribute('src') || '';
            if (src.startsWith('http') &&
                !src.includes('static.99acres') &&
                !src.includes('icon') &&
                !src.includes('logo') &&
                !src.includes('rera') &&
                !src.includes('avatar')) {
              imageUrl = src;
              break;
            }
          }
        }

        results.push({ name, locality, developer, reraId,
          bhks: [...bhkSet].filter(b => b >= 1 && b <= 6).sort(),
          sizeSqft, priceTexts, imageUrl,
        });
      } catch (_) {}
    });

    return {
      results,
      diag: {
        title: document.title,
        groupedTuples: document.querySelectorAll('[data-label^="GROUPED_PROJECT_TUPLE"]').length,
      }
    };
  });
}

// ─────────────────────────────────────────────
// NORMALIZE raw → clean API schema
// ─────────────────────────────────────────────
const BHK_DEF = {
  1: { sizeSqft: 650,  priceMin: 0.45, priceMax: 0.60 },
  2: { sizeSqft: 1200, priceMin: 0.85, priceMax: 1.10 },
  3: { sizeSqft: 1700, priceMin: 1.20, priceMax: 1.60 },
  4: { sizeSqft: 2400, priceMin: 1.80, priceMax: 2.50 },
  5: { sizeSqft: 3200, priceMin: 2.80, priceMax: 3.80 },
};

function normalize(raw) {
  // Clean locality — never use project name as area
  const area = (raw.locality || '').trim();
  const areaClean = (!area || /^bang|^beng/i.test(area)) ? 'Bengaluru' : area;

  // Price
  const priceInfo = raw.priceTexts.length ? parsePrice(raw.priceTexts[0]) : null;

  // Unit types
  const bhks = raw.bhks.length ? raw.bhks : [2, 3];
  const unitTypes = bhks.map(bhk => {
    const def = BHK_DEF[bhk] || BHK_DEF[2];
    return {
      unitTypeId: bhk,
      sizeSqft:   raw.sizeSqft > 100 ? raw.sizeSqft : def.sizeSqft,
      priceMin:   priceInfo ? priceInfo.priceMin : def.priceMin,
      priceMax:   priceInfo ? priceInfo.priceMax : def.priceMax,
      priceUnit:  'Cr',
    };
  });

  // Description — project name always first, no "by Builder" garbage
  const isRealDev = raw.developer &&
    raw.developer.toLowerCase() !== 'builder' &&
    raw.developer.length > 2 &&
    !raw.developer.toLowerCase().includes(raw.name.toLowerCase().split(' ')[0].toLowerCase());
  const devPart = isRealDev ? ` by ${raw.developer}` : '';
  const description = `${raw.name}${devPart} - Premium residential apartments in ${areaClean}, Bengaluru`;

  return {
    projectName: raw.name.trim(),
    description,
    reraNumber:  cleanRera(raw.reraId),
    imageUrl:    raw.imageUrl || '',
    location: {
      zone:      getZone(areaClean),
      area:      areaClean,
      city:      CONFIG.api.defaultCity,
      latitude:  12.9698,
      longitude: 77.7500,
    },
    unitTypes,
    amenityIds: CONFIG.api.amenityIds,
  };
}

// ─────────────────────────────────────────────
// MAIN SCRAPE
// ─────────────────────────────────────────────
async function scrape(debugMode) {
  let puppeteer;
  try { puppeteer = require('puppeteer'); }
  catch (_) { log.error('Run: npm install puppeteer'); process.exit(1); }

  log.step('━━━ PHASE 1: Scraping 99acres.com — Bengaluru ━━━');

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
           '--disable-blink-features=AutomationControlled', '--window-size=1280,900'],
  });

  const allProperties = [];

  try {
    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36');
    await page.setViewport({ width: 1280, height: 900 });
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-IN,en;q=0.9' });
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false });
      window.chrome = { runtime: {} };
    });
    await page.setRequestInterception(true);
    page.on('request', req => {
      const url = req.url();
      // Block fonts/media but ALLOW images — we need property photos
      if (['font', 'media'].includes(req.resourceType())) req.abort();
      // Block only non-property images (icons, tracking pixels, ads)
      else if (req.resourceType() === 'image' &&
               !url.includes('imagecdn.99acres.com') &&
               !url.includes('media') ) req.abort();
      else req.continue();
    });

    for (let pageNum = 1; pageNum <= CONFIG.maxPages; pageNum++) {
      const url = pageNum === 1
        ? CONFIG.scrapeUrl
        : CONFIG.scrapeUrl + `&page_no=${pageNum}`;

      log.info(`Loading page ${pageNum}: ${url}`);
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      } catch (e) { log.warn(`Load note: ${e.message.slice(0, 60)}`); }

      const { results, diag } = await extractFromPage(page, pageNum, debugMode);
      log.data(`  Title: ${diag.title}`);
      log.data(`  GROUPED_PROJECT_TUPLEs found: ${diag.groupedTuples}`);
      log.data(`  Raw extracted: ${results.length}`);

      const seen = new Set(allProperties.map(p => p.projectName));
      for (const raw of results) {
        if (!raw.name || seen.has(raw.name)) continue;
        seen.add(raw.name);
        allProperties.push(normalize(raw));
      }
      log.success(`Page ${pageNum}: total so far: ${allProperties.length}`);
      if (pageNum < CONFIG.maxPages) await sleep(3000);
    }
  } finally {
    await browser.close();
  }

  // Take only the latest N
  const limited = allProperties.slice(0, CONFIG.limit);
  log.success(`\nScraping done. Using top ${limited.length} of ${allProperties.length} properties.`);
  limited.forEach((p, i) =>
    log.data(`  ${i+1}. ${p.projectName} — ${p.location.area} [${p.unitTypes.map(u => u.unitTypeId + 'BHK').join(',')}]`)
  );
  return limited;
}

// ─────────────────────────────────────────────
// BUILD FORM FIELDS
// ─────────────────────────────────────────────
function buildFormFields(p) {
  const cfg = CONFIG.api;
  const loc = p.location;
  const f = {};
  f['projectName']          = p.projectName;
  f['reraNumber']           = p.reraNumber;
  f['description']          = p.description;
  f['constructionStatusid'] = cfg.constructionStatusid;
  f['developerId']          = cfg.developerId;
  f['projectTypeId']        = cfg.projectTypeId;
  f['location.zone']        = loc.zone;
  f['location.area']        = loc.area;
  f['location.city']        = loc.city;
  f['location.latitude']    = loc.latitude;
  f['location.longitude']   = loc.longitude;
  p.unitTypes.forEach((u, i) => {
    f[`unitTypes[${i}].unitTypeId`] = u.unitTypeId;
    f[`unitTypes[${i}].sizeSqft`]   = u.sizeSqft;
    f[`unitTypes[${i}].priceMin`]   = u.priceMin;
    f[`unitTypes[${i}].priceMax`]   = u.priceMax;
    f[`unitTypes[${i}].priceUnit`]  = u.priceUnit;
  });
  cfg.amenityIds.forEach((id, i) => { f[`amenityIds[${i}]`] = id; });
  f['images[0].sortOrder'] = 1;
  return f;
}

// fields: plain key-value object
// files:  array of { fieldName, fileName, mimeType, buffer }
function buildMultipart(fields, files = []) {
  const boundary = '----FormBoundary' + Math.random().toString(16).slice(2);
  const parts = [];
  const CRLF = Buffer.from('\r\n');

  // Text fields
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`
    ));
  }

  // File fields
  for (const file of files) {
    const header = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; filename="${file.fileName}"\r\nContent-Type: ${file.mimeType}\r\n\r\n`
    );
    parts.push(Buffer.concat([header, file.buffer, CRLF]));
  }

  parts.push(Buffer.from(`--${boundary}--\r\n`));
  const body = Buffer.concat(parts);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

function postFormData(url, fields, files = []) {
  return new Promise((resolve, reject) => {
    const { body, contentType } = buildMultipart(fields, files);
    const pu = new URL(url);
    const lib = pu.protocol === 'https:' ? https : http;
    const req = lib.request({
      hostname: pu.hostname, port: pu.port,
      path: pu.pathname + pu.search, method: 'POST',
      headers: { 'Content-Type': contentType, 'Content-Length': body.length, 'Accept': 'application/json' },
      timeout: 30000,
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => resolve({ statusCode: res.statusCode, body: d }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('POST timed out')); });
    req.write(body);
    req.end();
  });
}

// ─────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────
async function main() {
  const args      = process.argv.slice(2);
  const dryRun    = args.includes('--dry-run');
  const debugMode = args.includes('--debug');

  console.log('\n\x1b[1m\x1b[33m  PropSync — 99acres.com → RE Projects API\x1b[0m\n');

  const properties = await scrape(debugMode);

  if (properties.length === 0) {
    log.error('No properties scraped. Run with --debug to inspect HTML.');
    process.exit(1);
  }

  fs.writeFileSync(CONFIG.outputFile, JSON.stringify(properties, null, 2));

  log.step('━━━ PHASE 2: Submitting to API ━━━');
  log.info(`Endpoint : ${CONFIG.apiUrl}`);
  log.info(`Count    : ${properties.length} properties\n`);

  const results = { success: [], failed: [] };

  for (let i = 0; i < properties.length; i++) {
    const prop   = properties[i];
    const fields = buildFormFields(prop);

    log.info(`[${i+1}/${properties.length}] "${prop.projectName}"`);
    log.data(`  Image URL: ${prop.imageUrl || '(none — will use placeholder)'}`);
    console.log('\x1b[90m' + '─'.repeat(62) + '\x1b[0m');
    Object.entries(fields).forEach(([k, v]) =>
      console.log(`  \x1b[33m${k.padEnd(35)}\x1b[0m \x1b[97m${v}\x1b[0m`)
    );
    console.log('\x1b[90m' + '─'.repeat(62) + '\x1b[0m\n');

    if (dryRun) {
      results.success.push({ property: prop.projectName, status: 'dry-run' });
      continue;
    }

    // Download property image
    let files = [];
    if (prop.imageUrl) {
      log.info(`  Downloading image: ${prop.imageUrl.slice(0, 80)}`);
      const imgBuffer = await downloadImage(prop.imageUrl);
      if (imgBuffer) {
        const ext = prop.imageUrl.includes('.png') ? 'png' : prop.imageUrl.includes('.webp') ? 'webp' : 'jpg';
        files.push({
          fieldName: 'images[0].file',
          fileName:  `property-${i}.${ext}`,
          mimeType:  mimeType(prop.imageUrl),
          buffer:    imgBuffer,
        });
        log.success(`  Image downloaded: ${imgBuffer.length} bytes`);
      } else {
        log.warn(`  Image download failed, using placeholder`);
        files = await getPlaceholderImage();
      }
    } else {
      log.warn(`  No image URL found, using placeholder`);
      files = await getPlaceholderImage();
    }

    try {
      const { statusCode, body } = await postFormData(CONFIG.apiUrl, fields, files);

      console.log(`\n  \x1b[90m── API Response ──────────────────────────────\x1b[0m`);
      console.log(`  Status  : ${statusCode}`);
      console.log(`  Body    : ${body || '(empty)'}`);
      try {
        const json = JSON.parse(body);
        console.log(`  Parsed  : ${JSON.stringify(json, null, 2).split('\n').join('\n  ')}`);
      } catch (_) {}
      console.log(`  \x1b[90m──────────────────────────────────────────────\x1b[0m\n`);

      if (statusCode >= 200 && statusCode < 300) {
        log.success(`  ✓ Submitted successfully (HTTP ${statusCode})`);
        results.success.push({ property: prop.projectName, statusCode, response: body });
      } else {
        log.error(`  ✗ Failed (HTTP ${statusCode})`);
        results.failed.push({ property: prop.projectName, statusCode, error: body });
      }
    } catch (err) {
      log.error(`  ✗ Network error: ${err.message}`);
      results.failed.push({ property: prop.projectName, error: err.message });
    }

    await sleep(500);
  }

  log.step('━━━ SUMMARY ━━━');
  log.success(`Success : ${results.success.length}`);
  if (results.failed.length) log.error(`Failed  : ${results.failed.length}`);
  fs.writeFileSync(path.join(__dirname, 'submission_report.json'), JSON.stringify(results, null, 2));
  log.info(`Report  → submission_report.json`);
}

main().catch(e => { log.error(e.message); process.exit(1); });