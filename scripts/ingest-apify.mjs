// Connettore Apify → Supabase.
// Gira le marche configurate sull'actor Luxury Watch Marketplace Scraper,
// normalizza i record e li scrive in watch_listings.
//
// Variabili d'ambiente richieste:
//   APIFY_TOKEN           token API Apify
//   APIFY_ACTOR_ID        id dell'actor (es. PdEbxCQCISF9Qd2bA)
//   SUPABASE_URL          url progetto Supabase
//   SUPABASE_SERVICE_KEY  secret key Supabase
//   MAX_PER_BRAND         (opzionale) risultati per marca, default 25
import { createClient } from '@supabase/supabase-js';

const {
  APIFY_TOKEN, APIFY_ACTOR_ID, SUPABASE_URL, SUPABASE_SERVICE_KEY,
  MAX_PER_BRAND = '25'
} = process.env;

for (const [k, v] of Object.entries({ APIFY_TOKEN, APIFY_ACTOR_ID, SUPABASE_URL, SUPABASE_SERVICE_KEY })) {
  if (!v) { console.error(`Manca la variabile ${k}`); process.exit(1); }
}

// Marche da raccogliere (una run per marca).
const BRANDS = [
  'Rolex', 'Omega', 'Patek Philippe', 'Audemars Piguet', 'Cartier',
  'Vacheron Constantin', 'Jaeger-LeCoultre', 'Tudor', 'Breitling',
  'IWC', 'TAG Heuer', 'Longines', 'Panerai'
];

// Tasso di cambio verso EUR (statico di sicurezza; il front-end usa comunque tassi live).
const FX = { USD: 0.92, EUR: 1, CHF: 1.06, GBP: 1.17, JPY: 0.0061 };

const COUNTRY = {
  'United States of America': 'US', 'United States': 'US', 'USA': 'US',
  'Germany': 'DE', 'Italy': 'IT', 'Switzerland': 'CH', 'France': 'FR',
  'Spain': 'ES', 'United Kingdom': 'GB', 'Great Britain': 'GB',
  'Japan': 'JP', 'Hong Kong': 'HK', 'Singapore': 'SG',
  'United Arab Emirates': 'AE', 'Netherlands': 'NL', 'Austria': 'AT',
  'Belgium': 'BE', 'Canada': 'CA', 'Australia': 'AU'
};

function styleOf(s) {
  s = (s || '').toLowerCase();
  if (/(submariner|sea-?dweller|seamaster|diver|pelagos|submersible|luminor|fifty)/.test(s)) return 'diver';
  if (/(daytona|speedmaster|chrono|navitimer|carrera|big bang)/.test(s)) return 'chrono';
  if (/(gmt|explorer ii)/.test(s)) return 'gmt';
  if (/(nautilus|royal oak|overseas|aquanaut|integral)/.test(s)) return 'integrated';
  return 'dress';
}

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) { h = (h * 31 + str.charCodeAt(i)) | 0; }
  return (h >>> 0).toString(36);
}

function parsePrice(p) {
  if (typeof p === 'number') return p;
  const n = parseFloat(String(p).replace(/[^0-9.]/g, ''));
  return isFinite(n) ? n : 0;
}

function modelFrom(title, brand) {
  let m = String(title || '').replace(new RegExp(brand, 'ig'), '').replace(/^[\s\-–—]+/, '').trim();
  return m.split(/\s+/).slice(0, 6).join(' ') || title || '';
}

async function runBrand(brand) {
  const url = `https://api.apify.com/v2/acts/${APIFY_ACTOR_ID}/run-sync-get-dataset-items?token=${APIFY_TOKEN}`;
  const body = {
    brand,
    includePlatforms: ['chrono24'],
    maxItems: parseInt(MAX_PER_BRAND, 10),
    enrichChrono24Details: false
  };
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!r.ok) { console.error(`${brand}: HTTP ${r.status}`); return []; }
  const items = await r.json();
  return Array.isArray(items) ? items.map((raw) => normalize(raw, brand)).filter(Boolean) : [];
}

function normalize(raw, brand) {
  const priceOrig = parsePrice(raw.price);
  if (priceOrig <= 0) return null; // scarta "price on request"
  const cur = 'USD'; // l'actor normalizza i prezzi in USD
  const priceEUR = Math.round(priceOrig * (FX[cur] || 1));
  const country = COUNTRY[raw.sellerCountry] || '';
  const title = raw.title || `${brand} ${raw.reference || ''}`.trim();
  return {
    id: `chrono24-${raw.reference || 'na'}-${hash(title + priceOrig + (raw.sellerCountry || ''))}`,
    brand,
    model: modelFrom(title, brand),
    ref: raw.reference || '-',
    year: raw.productionYear || null,
    country,
    cur: 'EUR',             // prezzo già convertito in EUR
    price: priceEUR,
    type: 'buy_now',
    fullSet: raw.completeness === 'FULL_SET',
    cert: false,
    platform: 'Chrono24',
    media: null,            // riempito dopo (mediana per referenza)
    c24: null,
    img: null,              // nessuna foto da questa fonte (per ora)
    url: null,              // nessun link diretto (il sito apre la ricerca Chrono24)
    title,
    style: styleOf(title),
    dial: '#12151d',
    date: true
  };
}

// Mediana dei prezzi per referenza → usata come riferimento di mercato.
function applyReferenceMedian(items) {
  const byRef = {};
  for (const it of items) { (byRef[it.ref] ||= []).push(it.price); }
  const median = (arr) => {
    const a = [...arr].sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
  };
  for (const it of items) {
    const med = median(byRef[it.ref]);
    it.media = med;
    it.c24 = med;
  }
  return items;
}

async function main() {
  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });

  let all = [];
  for (const brand of BRANDS) {
    try {
      const items = await runBrand(brand);
      all = all.concat(items);
      console.log(`${brand}: ${items.length} annunci`);
    } catch (e) {
      console.error(`${brand}: errore`, e.message);
    }
  }

  if (!all.length) { console.log('Nessun dato raccolto.'); return; }

  // Dedup per id, poi riferimento di mercato.
  const seen = new Set();
  all = all.filter((it) => (seen.has(it.id) ? false : (seen.add(it.id), true)));
  applyReferenceMedian(all);

  const rows = all.map((w) => ({
    id: w.id, source: 'chrono24', ref: w.ref, brand: w.brand,
    price_eur: w.price, ends_at: null,
    updated_at: new Date().toISOString(), payload: w
  }));

  // Upsert a blocchi.
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const { error } = await sb.from('watch_listings').upsert(chunk, { onConflict: 'id' });
    if (error) { console.error(error); process.exit(1); }
  }
  console.log(`Upsert completato: ${rows.length} annunci reali in watch_listings.`);
}

main();
