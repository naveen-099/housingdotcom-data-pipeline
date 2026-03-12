# PropSync — housing.com → RE Projects API

Scrapes properties from **housing.com/in** and submits them to your RE Projects API as multipart form-data.

---

## Files

| File | Purpose |
|------|---------|
| `scraper.js` | Main scraper — uses Node.js built-ins only (no npm) |
| `scraper-puppeteer.js` | Puppeteer version — handles JS-rendered pages |
| `scraped.json` | Output: scraped property data |
| `submission_report.json` | Output: API submission results |

---

## Quick Start

### Option A — No dependencies (scraper.js)
```bash
node scraper.js             # Scrape + submit all
node scraper.js --dry-run   # Scrape + print payloads (no POST)
node scraper.js --scrape-only   # Only scrape, save to scraped.json
node scraper.js --submit-only   # Submit from existing scraped.json
```

### Option B — Puppeteer (handles JS-heavy pages)
```bash
npm install puppeteer
node scraper-puppeteer.js
node scraper-puppeteer.js --dry-run
```

---

## API Endpoint

```
POST http://11.11.11.11:8093/api/re/projects
Content-Type: multipart/form-data
```

### Sample Payload Sent Per Property

```
projectName:           Prestige Lakeside Habitat
reraNumber:            PRM/KA/RERA/1251/308/PR/220123/001001
description:           Premium residential apartments in Whitefield
constructionStatusid:  5
developerId:           1
projectTypeId:         1
location.zone:         East
location.area:         Whitefield
location.city:         Bengaluru
location.latitude:     12.9698
location.longitude:    77.7500
unitTypes[0].unitTypeId: 1
unitTypes[0].sizeSqft:   1200
unitTypes[0].priceMin:   0.85
unitTypes[0].priceMax:   0.95
unitTypes[0].priceUnit:  Cr
unitTypes[1].unitTypeId: 2
unitTypes[1].sizeSqft:   1600
unitTypes[1].priceMin:   1.15
unitTypes[1].priceMax:   1.35
unitTypes[1].priceUnit:  Cr
amenityIds[0]:         5
amenityIds[1]:         6
images[0].sortOrder:   1
```

---

## Configuration

Edit the `CONFIG` block at the top of `scraper.js`:

```js
const CONFIG = {
  scrapeUrl: 'https://housing.com/in/buy/projects/bangalore/bengaluru',
  maxPages: 3,           // How many pages to scrape
  requestDelay: 1200,    // ms between page requests
  apiUrl: 'http://11.11.11.11:8093/api/re/projects',
  api: {
    constructionStatusid: 5,
    developerId: 1,
    projectTypeId: 1,
    defaultZone: 'East',
    defaultCity: 'Bengaluru',
    amenityIds: [5, 6],
  },
};
```

---

## How It Works

```
housing.com/in
     │
     ├─ HTTP GET (with browser headers)
     │
     ├─ Parse HTML:
     │   1. JSON-LD structured data   ← most reliable
     │   2. __NEXT_DATA__ JSON blob   ← Next.js apps
     │   3. HTML card DOM fallback    ← last resort
     │
     ├─ Normalize → { projectName, location, unitTypes, ... }
     │
     └─ POST multipart/form-data → http://11.11.11.11:8093/api/re/projects
```

---

## Notes

- housing.com is a **Next.js SPA** — if `scraper.js` extracts 0 properties, use `scraper-puppeteer.js` which renders the full page in a headless Chrome.
- RERA numbers are auto-generated in the format `PRM/KA/RERA/1251/308/PR/220123/XXXXXX` when not found on the listing.
- The scraper uses a polite delay between requests to avoid rate limiting.
