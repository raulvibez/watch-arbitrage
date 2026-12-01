// Connettore eBay (memo23/ebay-search-scraper-ppe) → Supabase.
// Prende annunci eBay (buy-now + aste), li abbina al prezzo di rivendita Chrono24
// per referenza, e li scrive in watch_listings con source='ebay'.
//
// Variabili d'ambiente richieste (già presenti come secret GitHub):
//   APIFY_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_KEY
//   MAX_PER_BRAND (opzionale, default 20)
//   EBAY_MARKET   (opzionale, default "ebay.com")
import { createClient } from '@supabase/supabase-js';

const EBAY_ACTOR = 'memo23~ebay-search-scraper-ppe';
const { APIFY_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_KEY,
        MAX_PER_BRAND = '20', EBAY_MARKET = 'ebay.com' } = process.env;

for (const [k, v] of Object.entries({ APIFY_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_KEY })) {
  if (!v) { console.error(`Manca la variabile ${k}`); process.exit(1); }
}

const BRANDS = [
  'Rolex', 'Omega', 'Patek Philippe', 'Audemars Piguet', 'Cartier',
  'Vacheron Constantin', 'Jaeger-LeCoultre', 'Tudor', 'Breitling',
  'IWC', 'TAG Heuer', 'Longines', 'Panerai'
];
const MARKET_COUNTRY = { 'ebay.com': 'US', 'ebay.co.uk': 'GB', 'ebay.de': 'DE', 'ebay.it': 'IT', 'ebay.fr': 'FR', 'ebay.es': 'ES', 'ebay.ch': 'CH' };
const FX = { USD: 0.92, EUR: 1, CHF: 1.06, GBP: 1.17, JPY: 0.0061, HKD: 0.118, AED: 0.25, SGD: 0.68, CAD: 0.67, AUD: 0.60 };

const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });

function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function parsePrice(p) { if (typeof p === 'number') return p; const n = parseFloat(String(p).replace(/[^0-9.]/g, '')); return isFinite(n) ? n : 0; }
function styleOf(s) { s = (s || '').toLowerCase();
  if (/(submariner|sea-?dweller|seamaster|diver|pelagos|submersible|luminor)/.test(s)) return 'diver';
  if (/(daytona|speedmaster|chrono|navitimer|carrera|big bang)/.test(s)) return 'chrono';
  if (/(gmt|explorer ii)/.test(s)) return 'gmt';
  if (/(nautilus|royal oak|overseas|aquanaut)/.test(s)) return 'integrated';
  return 'dress'; }

// Mappa referenza → prezzo di rivendita Chrono24 (mediana già calcolata), dai dati Chrono24 in DB.
async function loadChrono24Refs() {
  const { data, error } = await sb.from('watch_listings').select('payload').eq('source', 'chrono24').limit(5000);
  if (error) { console.error('Lettura Chrono24 fallita:', error.message); return { map: {}, refs: [] }; }
  const map = {};
  for (const r of (data || [])) {
    const p = r.payload; const ref = (p.ref || '').toUpperCase();
    if (ref && ref !== '-' && ref.length >= 4) map[ref] = p.c24 || p.media || null;
  }
  // referenze più lunghe prima: match più specifico
  const refs = Object.keys(map).sort((a, b) => b.length - a.length);
  return { map, refs };
}

async function runBrand(brand) {
  const url = `https://api.apify.com/v2/acts/${EBAY_ACTOR}/run-sync-get-dataset-items?token=${APIFY_TOKEN}`;
  const body = {
    searchQuery: `${brand} watch`,
    marketplace: EBAY_MARKET,
    mode: 'active',
    detailedItems: false,
    compact: true,
    maxItems: parseInt(MAX_PER_BRAND, 10),
    titleMustInclude: brand,
    excludeKeywords: ['strap', 'band', 'parts', 'repair', 'box only', 'manual', 'booklet']
  };
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) { console.error(`${brand}: HTTP ${r.status}`); return []; }
  const items = await r.json();
  return Array.isArray(items) ? items : [];
}

function normalize(raw, brand, refIndex) {
  const priceOrig = parsePrice(raw.priceValue ?? raw.price);
  if (priceOrig <= 0) return null;
  const cur = (raw.currency || 'USD').toUpperCase();
  const priceEUR = Math.round(priceOrig * (FX[cur] || 1));
  const title = raw.title || brand;
  const T = title.toUpperCase().replace(/\s+/g, '');
  // trova una referenza nota dentro al titolo → prezzo di rivendita Chrono24
  let ref = '-', c24 = null;
  for (const R of refIndex.refs) { if (T.includes(R)) { ref = R; c24 = refIndex.map[R]; break; } }
  const isAuction = /auction/i.test(raw.buyingFormat || '');
  const img = raw.image || (Array.isArray(raw.images) ? raw.images[0] : null) || null;
  const country = (raw.sellerCountry || raw.itemLocation || MARKET_COUNTRY[EBAY_MARKET] || 'US');
  const cc = typeof country === 'string' && country.length === 2 ? country.toUpperCase() : (MARKET_COUNTRY[EBAY_MARKET] || 'US');
  return {
    id: `ebay-${raw.itemId || hash((raw.url || '') + priceOrig)}`,
    brand,
    model: title.replace(new RegExp(brand, 'ig'), '').trim().split(/\s+/).slice(0, 6).join(' ') || title,
    ref,
    year: null,
    country: cc,
    cur: 'EUR',
    price: priceEUR,
    type: isAuction ? 'auction_scheduled' : 'buy_now',
    fullSet: /full set|box.*papers|papers.*box/i.test(title),
    cert: false,
    platform: 'eBay',
    media: c24,
    c24: c24,
    img,
    url: raw.url || null,
    title,
    style: styleOf(title),
    dial: '#12151d',
    date: true
  };
}

async function main() {
  const refIndex = await loadChrono24Refs();
  console.log(`Riferimenti Chrono24 caricati: ${refIndex.refs.length}`);

  let all = [];
  for (const brand of BRANDS) {
    try {
      const raws = await runBrand(brand);
      const items = raws.map((r) => normalize(r, brand, refIndex)).filter(Boolean);
      all = all.concat(items);
      const withRef = items.filter((i) => i.ref !== '-').length;
      console.log(`${brand}: ${items.length} annunci (${withRef} con riferimento Chrono24)`);
    } catch (e) { console.error(`${brand}: errore`, e.message); }
  }
  if (!all.length) { console.log('Nessun dato eBay raccolto.'); return; }

  const seen = new Set();
  all = all.filter((it) => (seen.has(it.id) ? false : (seen.add(it.id), true)));

  const rows = all.map((w) => ({
    id: w.id, source: 'ebay', ref: w.ref, brand: w.brand,
    price_eur: w.price, ends_at: null, updated_at: new Date().toISOString(), payload: w
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('watch_listings').upsert(rows.slice(i, i + 500), { onConflict: 'id' });
    if (error) { console.error(error); process.exit(1); }
  }
  console.log(`Upsert eBay completato: ${rows.length} annunci in watch_listings.`);
}

main();
