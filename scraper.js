/**
 * PropSync — housing.com Scraper + RE Projects API Submitter
 *
 * Usage:
 *   node scraper.js                  # Scrape + submit all
 *   node scraper.js --dry-run        # Scrape + show payload, no POST
 *   node scraper.js --scrape-only    # Only scrape, save to scraped.json
 *   node scraper.js --submit-only    # Submit from existing scraped.json
 */

const https = require('https');
const http  = require('http');
const zlib  = require('zlib');
const fs    = require('fs');
const path  = require('path');

// ─────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────
const CONFIG = {
  scrapeUrl: 'https://housing.com/in/buy/projects/bangalore/bengaluru',
  maxPages: 3,
  requestDelay: 1500,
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
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'en-IN,en-GB;q=0.9,en;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br',
    'Connection': 'keep-alive',
    'Cache-Control': 'max-age=0',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
    'sec-ch-ua': '"Google Chrome";v="123", "Not:A-Brand";v="8", "Chromium";v="123"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
  },
};

// ─────────────────────────────────────────────
// LOGGER
// ─────────────────────────────────────────────
const log = {
  info:    (msg) => console.log(`\x1b[36m[INFO]\x1b[0m  ${msg}`),
  success: (msg) => console.log(`\x1b[32m[OK]\x1b[0m    ${msg}`),
  warn:    (msg) => console.log(`\x1b[33m[WARN]\x1b[0m  ${msg}`),
  error:   (msg) => console.log(`\x1b[31m[ERR]\x1b[0m   ${msg}`),
  data:    (msg) => console.log(`\x1b[35m[DATA]\x1b[0m  ${msg}`),
  step:    (msg) => console.log(`\n\x1b[1m${msg}\x1b[0m`),
};

// ─────────────────────────────────────────────
// HTTP GET with gzip/br decompression + redirect follow
// ─────────────────────────────────────────────
function httpGet(url, extraHeaders = {}, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 5) return reject(new Error('Too many redirects'));

    const parsedUrl = new URL(url);
    const lib = parsedUrl.protocol === 'https:' ? https : http;

    const options = {
      hostname: parsedUrl.hostname,
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'GET',
      headers: { ...CONFIG.headers, ...extraHeaders },
      timeout: 25000,
    };

    const req = lib.request(options, (res) => {
      // Follow redirects
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        const redirectUrl = res.headers.location.startsWith('http')
          ? res.headers.location
          : `${parsedUrl.protocol}//${parsedUrl.hostname}${res.headers.location}`;
        log.info(`Redirect → ${redirectUrl}`);
        return resolve(httpGet(redirectUrl, extraHeaders, redirectCount + 1));
      }

      // Decompress response
      const encoding = res.headers['content-encoding'];
      let stream = res;
      if (encoding === 'gzip')         stream = res.pipe(zlib.createGunzip());
      else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate());
      else if (encoding === 'br')      stream = res.pipe(zlib.createBrotliDecompress());

      const chunks = [];
      stream.on('data', chunk => chunks.push(chunk));
      stream.on('end', () => resolve({
        statusCode: res.statusCode,
        body: Buffer.concat(chunks).toString('utf8'),
        headers: res.headers,
      }));
      stream.on('error', reject);
    });

    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timed out')); });
    req.end();
  });
}

// ─────────────────────────────────────────────
// MULTIPART FORM-DATA BUILDER
// ─────────────────────────────────────────────
function buildMultipart(fields) {
  const boundary = '----FormBoundary' + Math.random().toString(16).slice(2);
  const lines = [];
  for (const [key, value] of Object.entries(fields)) {
    lines.push(`--${boundary}`);
    lines.push(`Content-Disposition: form-data; name="${key}"`);
    lines.push('');
    lines.push(String(value));
  }
  lines.push(`--${boundary}--`);
  const body = lines.join('\r\n');
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

// ─────────────────────────────────────────────
// POST FORM-DATA TO API
// ─────────────────────────────────────────────
function postFormData(url, fields) {
  return new Promise((resolve, reject) => {
    const { body, contentType } = buildMultipart(fields);
    const parsedUrl = new URL(url);
    const lib = parsedUrl.protocol === 'https:' ? https : http;
    const buf = Buffer.from(body, 'utf8');

    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        'Content-Length': buf.length,
        'Accept': 'application/json',
      },
      timeout: 30000,
    };

    const req = lib.request(options, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve({ statusCode: res.statusCode, body: data }));
    });

    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('POST timed out')); });
    req.write(buf);
    req.end();
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ─────────────────────────────────────────────
// RERA NUMBER GENERATOR
// ─────────────────────────────────────────────
let reraCounter = 1000;
function generateReraNumber() {
  reraCounter++;
  return `PRM/KA/RERA/1251/308/PR/220123/${String(reraCounter).padStart(6, '0')}`;
}

function decodeHtml(str = '') {
  return str
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// ─────────────────────────────────────────────
// PARSERS
// ─────────────────────────────────────────────
function parseHousingComPage(html) {
  const properties = [];

  // Strategy 1: __NEXT_DATA__ JSON blob (most reliable for Next.js apps)
  const nextMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (nextMatch) {
    try {
      const nextData = JSON.parse(nextMatch[1]);
      const extracted = extractFromNextData(nextData);
      properties.push(...extracted);
      if (extracted.length > 0) log.data(`  → __NEXT_DATA__: ${extracted.length} projects found`);
    } catch (e) {
      log.warn(`  __NEXT_DATA__ parse error: ${e.message}`);
    }
  }

  // Strategy 2: JSON-LD structured data
  if (properties.length === 0) {
    const jsonLdRe = /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
    let jm;
    while ((jm = jsonLdRe.exec(html)) !== null) {
      try {
        const parsed = JSON.parse(jm[1]);
        const block = parsed['@graph'] ? parsed['@graph'] : [parsed];
        block.forEach(item => {
          if (['ApartmentComplex','Residence','RealEstateListing'].includes(item['@type'])) {
            const prop = parseJsonLdBlock(item);
            if (prop) properties.push(prop);
          }
        });
      } catch (_) {}
    }
    if (properties.length > 0) log.data(`  → JSON-LD: ${properties.length} projects found`);
  }

  // Strategy 3: Inline window.__STATE__ or similar
  if (properties.length === 0) {
    const stateMatch = html.match(/window\.__(?:STATE|DATA|INITIAL_STATE)__\s*=\s*({[\s\S]*?});\s*<\/script>/);
    if (stateMatch) {
      try {
        const state = JSON.parse(stateMatch[1]);
        const extracted = extractFromNextData(state);
        properties.push(...extracted);
        if (extracted.length > 0) log.data(`  → window.__STATE__: ${extracted.length} projects found`);
      } catch (_) {}
    }
  }

  // Strategy 4: HTML card fallback
  if (properties.length === 0) {
    log.warn('  → Falling back to HTML card parsing');
    properties.push(...parseHtmlCards(html));
  }

  // Deduplicate by name
  const seen = new Set();
  return properties.filter(p => {
    if (!p.projectName || p.projectName.length < 3) return false;
    if (seen.has(p.projectName)) return false;
    seen.add(p.projectName);
    return true;
  });
}

function extractFromNextData(obj, depth = 0, results = []) {
  if (depth > 12 || !obj || typeof obj !== 'object') return results;

  // Detect a project object
  const name = obj.projectName || obj.project_name;
  if (name && typeof name === 'string' && name.length > 3) {
    const loc = obj.location || obj.address || {};
    results.push({
      projectName: decodeHtml(name),
      description: decodeHtml(obj.description || obj.tagline || `${name} - Premium residential project`),
      reraNumber: obj.reraId || obj.rera_id || obj.reraNumber || generateReraNumber(),
      location: {
        zone: loc.zone || CONFIG.api.defaultZone,
        area: decodeHtml(loc.area || loc.locality || loc.addressLocality || 'Bengaluru'),
        city: decodeHtml(loc.city || CONFIG.api.defaultCity),
        latitude: parseFloat(loc.latitude || loc.lat) || 12.9698,
        longitude: parseFloat(loc.longitude || loc.lng) || 77.7500,
      },
      unitTypes: buildUnitTypes(obj.unitTypes || obj.configurations || obj.bhkConfigs || []),
      amenityIds: CONFIG.api.amenityIds,
    });
  }

  const items = Array.isArray(obj) ? obj : Object.values(obj);
  items.slice(0, 60).forEach(v => extractFromNextData(v, depth + 1, results));
  return results;
}

function parseJsonLdBlock(block) {
  const name = block.name || block.headline;
  if (!name) return null;
  const address = block.address || {};
  const geo = block.geo || {};
  return {
    projectName: decodeHtml(name),
    description: decodeHtml(block.description || `${name} - Premium residential project`),
    reraNumber: generateReraNumber(),
    location: {
      zone: CONFIG.api.defaultZone,
      area: decodeHtml(address.addressLocality || address.streetAddress || 'Bengaluru'),
      city: decodeHtml(address.addressRegion || CONFIG.api.defaultCity),
      latitude: parseFloat(geo.latitude) || 12.9698,
      longitude: parseFloat(geo.longitude) || 77.7500,
    },
    unitTypes: defaultUnitTypes(),
    amenityIds: CONFIG.api.amenityIds,
  };
}

function parseHtmlCards(html) {
  const props = [];
  const cardRe = /<(?:article|div)[^>]*class="[^"]*(?:project|listing)[^"]*"[^>]*>([\s\S]*?)<\/(?:article|div)>/gi;
  let m;
  while ((m = cardRe.exec(html)) !== null) {
    const card = m[1];
    const nameM = card.match(/<h[123][^>]*>([^<]{5,80})<\/h[123]>/);
    if (!nameM) continue;
    const locM  = card.match(/class="[^"]*(?:locality|location|area)[^"]*"[^>]*>([^<]+)</);
    const name  = decodeHtml(nameM[1]);
    const area  = locM ? decodeHtml(locM[1]) : 'Bengaluru';
    const bhks  = [...new Set((card.match(/(\d)\s*BHK/gi) || []).map(b => parseInt(b)))].sort();
    props.push({
      projectName: name,
      description: `${name} - Premium residential project in ${area}`,
      reraNumber: generateReraNumber(),
      location: { zone: CONFIG.api.defaultZone, area, city: CONFIG.api.defaultCity, latitude: 12.9698, longitude: 77.7500 },
      unitTypes: bhks.length > 0 ? bhks.map((b, i) => makeBhkUnit(b, i)) : defaultUnitTypes(),
      amenityIds: CONFIG.api.amenityIds,
    });
  }
  return props;
}

// ─────────────────────────────────────────────
// UNIT TYPE HELPERS
// ─────────────────────────────────────────────
const BHK_CONFIG = {
  1: { unitTypeId: 1, sizeSqft: 650,  priceMin: 0.45, priceMax: 0.60 },
  2: { unitTypeId: 2, sizeSqft: 1200, priceMin: 0.85, priceMax: 1.10 },
  3: { unitTypeId: 3, sizeSqft: 1700, priceMin: 1.20, priceMax: 1.60 },
  4: { unitTypeId: 4, sizeSqft: 2400, priceMin: 1.80, priceMax: 2.50 },
};

function makeBhkUnit(bhk, index) {
  const cfg = BHK_CONFIG[bhk] || BHK_CONFIG[2];
  return { ...cfg, priceUnit: 'Cr' };
}

function buildUnitTypes(configs) {
  if (!Array.isArray(configs) || configs.length === 0) return defaultUnitTypes();
  return configs.slice(0, 4).map((c, i) => ({
    unitTypeId: c.unitTypeId || (i + 1),
    sizeSqft:   parseInt(c.sizeSqft || c.area || c.carpetArea || 1200),
    priceMin:   parseFloat(c.priceMin || c.minPrice || 0.85),
    priceMax:   parseFloat(c.priceMax || c.maxPrice || 1.20),
    priceUnit:  c.priceUnit || 'Cr',
  }));
}

function defaultUnitTypes() {
  return [
    { unitTypeId: 1, sizeSqft: 1200, priceMin: 0.85, priceMax: 0.95, priceUnit: 'Cr' },
    { unitTypeId: 2, sizeSqft: 1600, priceMin: 1.15, priceMax: 1.35, priceUnit: 'Cr' },
  ];
}

// ─────────────────────────────────────────────
// BUILD API FORM FIELDS
// ─────────────────────────────────────────────
function buildFormFields(property) {
  const cfg = CONFIG.api;
  const loc = property.location;
  const fields = {};

  fields['projectName']           = property.projectName;
  fields['reraNumber']            = property.reraNumber;
  fields['description']           = property.description;
  fields['constructionStatusid']  = cfg.constructionStatusid;
  fields['developerId']           = cfg.developerId;
  fields['projectTypeId']         = cfg.projectTypeId;
  fields['location.zone']         = loc.zone;
  fields['location.area']         = loc.area;
  fields['location.city']         = loc.city;
  fields['location.latitude']     = loc.latitude;
  fields['location.longitude']    = loc.longitude;

  property.unitTypes.forEach((unit, i) => {
    fields[`unitTypes[${i}].unitTypeId`] = unit.unitTypeId;
    fields[`unitTypes[${i}].sizeSqft`]   = unit.sizeSqft;
    fields[`unitTypes[${i}].priceMin`]   = unit.priceMin;
    fields[`unitTypes[${i}].priceMax`]   = unit.priceMax;
    fields[`unitTypes[${i}].priceUnit`]  = unit.priceUnit;
  });

  cfg.amenityIds.forEach((id, i) => { fields[`amenityIds[${i}]`] = id; });
  fields['images[0].sortOrder'] = 1;

  return fields;
}

// ─────────────────────────────────────────────
// SCRAPER
// ─────────────────────────────────────────────
async function scrapeHousingCom() {
  log.step('━━━ PHASE 1: Scraping housing.com ━━━');
  const allProperties = [];

  for (let page = 1; page <= CONFIG.maxPages; page++) {
    const url = page === 1
      ? CONFIG.scrapeUrl
      : `${CONFIG.scrapeUrl}?page=${page}`;

    log.info(`Fetching page ${page}: ${url}`);

    try {
      const { statusCode, body, headers } = await httpGet(url);
      log.data(`HTTP ${statusCode} | ${Math.round(body.length / 1024)} KB | encoding: ${headers['content-encoding'] || 'none'}`);

      if (statusCode === 403 || statusCode === 406 || statusCode === 429) {
        log.warn(`Blocked (HTTP ${statusCode}). housing.com requires JS rendering.`);
        log.warn(`→ Run: npm install puppeteer && node scraper-puppeteer.js --dry-run`);
        break;
      }

      if (statusCode !== 200) {
        log.warn(`Unexpected status ${statusCode}, skipping`);
        continue;
      }

      const pageProps = parseHousingComPage(body);
      log.success(`Page ${page}: ${pageProps.length} properties extracted`);
      pageProps.forEach(p => log.data(`  • ${p.projectName} — ${p.location.area}`));
      allProperties.push(...pageProps);

    } catch (err) {
      log.error(`Page ${page} failed: ${err.message}`);
    }

    if (page < CONFIG.maxPages) {
      log.info(`Waiting ${CONFIG.requestDelay}ms...`);
      await sleep(CONFIG.requestDelay);
    }
  }

  log.success(`\nTotal scraped: ${allProperties.length} properties`);
  return allProperties;
}

// ─────────────────────────────────────────────
// SUBMITTER
// ─────────────────────────────────────────────
async function submitProperties(properties, dryRun = false) {
  log.step('━━━ PHASE 2: Submitting to API ━━━');
  log.info(`Endpoint : ${CONFIG.apiUrl}`);
  log.info(`Dry run  : ${dryRun}`);
  log.info(`Total    : ${properties.length} properties\n`);

  const results = { success: [], failed: [] };

  for (let i = 0; i < properties.length; i++) {
    const prop = properties[i];
    const fields = buildFormFields(prop);

    log.info(`[${i + 1}/${properties.length}] "${prop.projectName}"`);

    if (dryRun) {
      console.log('\x1b[90m' + '─'.repeat(60) + '\x1b[0m');
      Object.entries(fields).forEach(([k, v]) => {
        console.log(`  \x1b[33m${k.padEnd(35)}\x1b[0m ${v}`);
      });
      console.log('\x1b[90m' + '─'.repeat(60) + '\x1b[0m\n');
      results.success.push({ property: prop.projectName, status: 'dry-run' });
      continue;
    }

    try {
      const { statusCode, body } = await postFormData(CONFIG.apiUrl, fields);
      if (statusCode >= 200 && statusCode < 300) {
        log.success(`  ✓ HTTP ${statusCode}`);
        try { log.data(`  ${JSON.stringify(JSON.parse(body)).slice(0, 120)}`); } catch (_) { log.data(`  ${body.slice(0, 120)}`); }
        results.success.push({ property: prop.projectName, statusCode, response: body });
      } else {
        log.error(`  ✗ HTTP ${statusCode}: ${body.slice(0, 200)}`);
        results.failed.push({ property: prop.projectName, statusCode, error: body });
      }
    } catch (err) {
      log.error(`  ✗ ${err.message}`);
      results.failed.push({ property: prop.projectName, error: err.message });
    }

    await sleep(500);
  }

  return results;
}

// ─────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────
async function main() {
  const args        = process.argv.slice(2);
  const scrapeOnly  = args.includes('--scrape-only');
  const submitOnly  = args.includes('--submit-only');
  const dryRun      = args.includes('--dry-run');

  console.log('\n\x1b[1m\x1b[33m  PropSync — housing.com → RE Projects API\x1b[0m');
  console.log('  ─────────────────────────────────────────\n');

  let properties = [];

  if (!submitOnly) {
    properties = await scrapeHousingCom();

    if (properties.length === 0) {
      log.warn('No properties scraped.');
      log.warn('housing.com blocks plain HTTP. Use Puppeteer instead:');
      log.warn('  npm install puppeteer');
      log.warn('  node scraper-puppeteer.js --dry-run');
      process.exit(1);
    }

    fs.writeFileSync(CONFIG.outputFile, JSON.stringify(properties, null, 2));
    log.success(`Scraped data saved → ${CONFIG.outputFile}`);
    if (scrapeOnly) { log.info('--scrape-only: done.'); return; }
  } else {
    if (!fs.existsSync(CONFIG.outputFile)) {
      log.error(`scraped.json not found. Run without --submit-only first.`);
      process.exit(1);
    }
    properties = JSON.parse(fs.readFileSync(CONFIG.outputFile, 'utf8'));
    log.info(`Loaded ${properties.length} properties from ${CONFIG.outputFile}`);
  }

  const results = await submitProperties(properties, dryRun);

  log.step('━━━ SUMMARY ━━━');
  log.success(`Submitted OK : ${results.success.length}`);
  if (results.failed.length > 0) {
    log.error(`Failed       : ${results.failed.length}`);
    results.failed.forEach(f => log.error(`  • ${f.property}: ${f.error || f.statusCode}`));
  }

  const reportPath = path.join(__dirname, 'submission_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(results, null, 2));
  log.info(`Report saved → ${reportPath}`);
}

main().catch(err => {
  log.error('Fatal: ' + err.message);
  process.exit(1);
});