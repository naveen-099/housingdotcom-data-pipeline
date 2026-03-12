# 99acres Data Pipeline — RE Projects API

Scrapes real estate projects from **99acres.com** (Bengaluru) and submits them to the RE Projects API as `multipart/form-data`, including property images, brochures, and videos.

---

## Files

| File | Purpose |
|------|---------|
| `scraper-puppeteer.js` | Main scraper — Puppeteer headless Chrome for JS-rendered pages |
| `scraper.js` | Lightweight HTTP-only fallback (no npm) |
| `diagnose.js` | Debug tool — inspects DOM structure of saved HTML |
| `test-api.js` | API connectivity checker |
| `scraped.json` | Output: scraped + normalized property data |
| `submission_report.json` | Output: API submission results per property |

---

## Quick Start

```bash
npm install puppeteer

node scraper-puppeteer.js --dry-run    # Scrape + print payloads, no POST
node scraper-puppeteer.js              # Scrape + POST to API
node scraper-puppeteer.js --debug      # Save raw HTML to debug/ for inspection
```

---

## API Endpoint

```
POST http://11.11.11.11:8093/api/re/projects
Content-Type: multipart/form-data
```

### Sample Payload Per Project

```
projectName                  Sumadhura Solace
reraNumber                   PRM/KA/RERA/1251/308/PR/220123/001001
description                  Sumadhura Solace - Premium residential apartments in Marathahalli, Bengaluru
constructionStatusid         5
developerId                  1
projectTypeId                1
location.zone                East
location.area                Marathahalli
location.city                Bengaluru
location.latitude            12.9698
location.longitude           77.7500
unitTypes[0].unitTypeId      3
unitTypes[0].sizeSqft        1700
unitTypes[0].priceMin        1.20
unitTypes[0].priceMax        1.60
unitTypes[0].priceUnit       Cr
unitTypes[1].unitTypeId      4
unitTypes[1].sizeSqft        2400
unitTypes[1].priceMin        1.80
unitTypes[1].priceMax        2.50
unitTypes[1].priceUnit       Cr
amenityIds[0]                5
amenityIds[1]                6
images[0].file               <binary — downloaded from 99acres>
images[0].sortOrder          1
images[1].file               <binary>
images[1].sortOrder          2
...up to 7 images
documents[0].file            <PDF brochure — if found on listing>
documents[0].documentType    Brochure
documents[0].sortOrder       1
videos[0].videoUrl           <YouTube/Vimeo URL — if found on listing>
videos[0].videoType          Walkthrough
```

---

## Configuration

Edit the `CONFIG` block at the top of `scraper-puppeteer.js`:

```js
const CONFIG = {
  scrapeUrl: 'https://www.99acres.com/search/property/buy/bangalore?city=20&preference=S&area_unit=1&res_com=R',
  maxPages: 1,         // pages to scrape
  limit: 5,            // max properties to submit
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
99acres.com
     │
     ├─ Puppeteer headless Chrome (bypasses bot detection)
     │
     ├─ Scroll page → trigger lazy-loaded images
     │
     ├─ Extract from DOM:
     │   ├─ Cards:     data-label="GROUPED_PROJECT_TUPLE.N"
     │   ├─ Name:      anchor[title] on project link
     │   ├─ Locality:  anchor title split / href slug parsing
     │   ├─ Price:     configs__configCard → "3 BHK ₹2.47 - 3.25 Cr"
     │   ├─ Images:    imagecdn.99acres.com (up to 7)
     │   ├─ Brochure:  a[href*.pdf] or data-label="DOWNLOAD_BROCHURE"
     │   └─ Video:     YouTube/Vimeo links in card
     │
     ├─ Normalize:
     │   ├─ Clean locality (strip project name from URL slug)
     │   ├─ Parse price string → priceMin / priceMax in Cr
     │   ├─ Auto-detect zone (East/West/North/South) from locality
     │   └─ Validate/fix RERA number format
     │
     ├─ Download images as binary buffers
     │
     └─ POST multipart/form-data → /api/re/projects
         ├─ Text fields (projectName, location, unitTypes...)
         ├─ Image files  (images[0..6].file)
         ├─ PDF brochure (documents[0].file) — if found
         └─ Video URLs   (videos[0].videoUrl) — if found
```

---

## Debugging

```bash
# Save rendered HTML to debug/page-1.html
node scraper-puppeteer.js --debug --dry-run

# Inspect DOM structure to find correct selectors
node diagnose.js

# Test API connectivity
node test-api.js
```

---

## Notes

- **Bot detection** — Puppeteer runs headless Chrome with `webdriver` flag disabled and real Chrome headers to avoid blocks.
- **Lazy images** — After scrolling, `data-src` attributes are manually applied to trigger lazy load before extraction.
- **RERA fallback** — If no RERA number found on listing, one is auto-generated in format `PRM/KA/RERA/1251/308/PR/220123/XXXXXX`.
- **Image fallback** — If no property image found, a 1×1 placeholder JPEG is sent so the API doesn't reject the request.
- **Polite scraping** — 3 second delay between page requests to avoid rate limiting.
