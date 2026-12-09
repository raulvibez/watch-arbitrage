// Connettore Apify (memo23/chrono24-scraper) → Supabase.
// Gira le marche configurate, prende link annuncio + foto + specifiche,
// normalizza e scrive in watch_listings.
//
// Variabili d'ambiente richieste:
//   APIFY_TOKEN           token API Apify
//   APIFY_ACTOR_ID        memo23~chrono24-scraper
//   SUPABASE_URL          url progetto Supabase
//   SUPABASE_SERVICE_KEY  secret key Supabase
//   MAX_PER_BRAND         (opzionale) risultati per marca, default 25
import { createClient } from '@supabase/supabase-js';

const {
  APIFY_ACTOR_ID, SUPABASE_URL, SUPABASE_SERVICE_KEY,
  MAX_PER_BRAND = '25'
} = process.env;

// Pool di token Apify: usa APIFY_TOKEN e, se presenti, APIFY_TOKEN_2 / APIFY_TOKEN_3.
// Quando un token esaurisce il credito, lo scraper passa automaticamente al successivo.
const TOKENS = [process.env.APIFY_TOKEN, process.env.APIFY_TOKEN_2, process.env.APIFY_TOKEN_3].filter(Boolean);
if (!TOKENS.length) { console.error('Manca APIFY_TOKEN'); process.exit(1); }
for (const [k, v] of Object.entries({ APIFY_ACTOR_ID, SUPABASE_URL, SUPABASE_SERVICE_KEY })) {
  if (!v) { console.error(`Manca la variabile ${k}`); process.exit(1); }
}

const BRANDS = [
  'Rolex', 'Omega', 'Patek Philippe', 'Audemars Piguet', 'Cartier',
  'Vacheron Constantin', 'Jaeger-LeCoultre', 'Tudor', 'Breitling',
  'IWC', 'TAG Heuer', 'Longines', 'Panerai'
];

const FX = { USD: 0.92, EUR: 1, CHF: 1.06, GBP: 1.17, JPY: 0.0061, HKD: 0.118, AED: 0.25, SGD: 0.68, CAD: 0.67, AUD: 0.60, SEK: 0.088, DKK: 0.134 };

const COUNTRY = {
  'United States of America': 'US', 'United States': 'US', 'USA': 'US',
  'Germany': 'DE', 'Italy': 'IT', 'Switzerland': 'CH', 'France': 'FR',
  'Spain': 'ES', 'United Kingdom': 'GB', 'Great Britain': 'GB',
  'Japan': 'JP', 'Hong Kong': 'HK', 'Singapore': 'SG',
  'United Arab Emirates': 'AE', 'Netherlands': 'NL', 'Austria': 'AT',
  'Belgium': 'BE', 'Canada': 'CA', 'Australia': 'AU'
};
function countryCode(v) {
  if (!v) return '';
  if (typeof v === 'string' && v.length === 2) return v.toUpperCase();
  return COUNTRY[v] || '';
}

function styleOf(s) {
  s = (s || '').toLowerCase();
  if (/(submariner|sea-?dweller|seamaster|diver|pelagos|submersible|luminor|fifty)/.test(s)) return 'diver';
  if (/(daytona|speedmaster|chrono|navitimer|carrera|big bang)/.test(s)) return 'chrono';
  if (/(gmt|explorer ii)/.test(s)) return 'gmt';
  if (/(nautilus|royal oak|overseas|aquanaut|integral)/.test(s)) return 'integrated';
  return 'dress';
}
function hash(str) { let h = 0; for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function parsePrice(p) { if (typeof p === 'number') return p; const n = parseFloat(String(p).replace(/[^0-9.]/g, '')); return isFinite(n) ? n : 0; }

// Estrazione referenza dal titolo (stessa logica del front-end).
function refFromText(txt) {
  if (!txt) return null;
  let S = (' ' + txt + ' ').toUpperCase().replace(/,/g, ' ').replace(/\b\d{1,2}\s?MM\b/g, ' ');
  let m;
  if (m = S.match(/\bQ\d{6,7}\b/)) return m[0];
  if (m = S.match(/\bIW\d{6}\b/)) return m[0];
  if (m = S.match(/\bPAM\s?0?\d{3,5}\b/)) return m[0].replace(/\s/g, '');
  if (m = S.match(/\b\d{3}\.\d{2}\.\d{2}(?:\.\d{2}){0,2}\b/)) return m[0];
  if (m = S.match(/\b\d{4,5}\/\d[A-Z]{0,2}(?:-\d{3})?\b/)) return m[0];
  if (m = S.match(/\b[A-Z]{2,4}\d{4,6}\b/)) return m[0];
  if (m = S.match(/\b\d{4,6}[A-Z]{1,5}\b/)) return m[0];
  if (m = S.match(/\b\d{4,5}[A-Z]\b/)) return m[0];
  if (m = S.match(/\b\d{5,6}\b/)) return m[0];
  const all = S.match(/\b\d{4}\b/g) || [];
  for (const n of all) { const y = +n; if (y < 1900 || y > 2099) return n; }
  return null;
}
const validRef = (r) => !!r && r !== '-' && r.length >= 4;

async function runBrand(brand) {
  const body = {
    brands: [brand],
    maxItems: parseInt(MAX_PER_BRAND, 10),
    fetchListingDetails: true, // porta reference, anno, condizione, box&papers
    compact: true              // output pulito: listingUrl, mainImage, brand, model, reference, price, currency, year, condition, country...
  };
  for (let i = 0; i < TOKENS.length; i++) {
    const url = `https://api.apify.com/v2/acts/${APIFY_ACTOR_ID}/run-sync-get-dataset-items?token=${TOKENS[i]}`;
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.ok) { const items = await r.json(); return Array.isArray(items) ? items.map((raw) => normalize(raw, brand)).filter(Boolean) : []; }
    if ([401, 402, 403, 429].includes(r.status)) { console.warn(`${brand}: token #${i + 1} esaurito/limite (HTTP ${r.status}), provo il successivo`); continue; }
    console.error(`${brand}: HTTP ${r.status}`); return [];
  }
  console.error(`${brand}: tutti i token esauriti`); return [];
}

function normalize(raw, queriedBrand) {
  const priceOrig = parsePrice(raw.price);
  if (priceOrig <= 0) return null; // scarta "price on request"
  const cur = (raw.currency || 'USD').toUpperCase();
  const priceEUR = Math.round(priceOrig * (FX[cur] || 1));
  const brand = raw.brand || queriedBrand;
  const title = raw.title || `${brand} ${raw.referenceNumber || ''}`.trim();
  const img = raw.mainImage || (Array.isArray(raw.images) ? raw.images[0] : null) || null;
  if (!img) return null; // niente foto → scarta (richiesta utente)
  // referenza: quella dichiarata dall'annuncio, altrimenti estratta dal titolo
  let ref = (raw.referenceNumber && String(raw.referenceNumber).trim()) || refFromText(title) || '-';
  ref = String(ref).toUpperCase();
  const box = !!(raw.hasOriginalBox);
  const papers = !!(raw.hasOriginalPapers);
  return {
    id: `chrono24-${hash(String(raw.listingId || raw.listingUrl || title))}`,
    brand,
    model: raw.model || title,
    ref,
    year: raw.year || null,
    country: countryCode(raw.country),
    cur: 'EUR',
    price: priceEUR,
    type: 'buy_now',
    fullSet: box && papers,
    cert: false,
    platform: 'Chrono24',
    seller: raw.dealerName || raw.dealer || raw.sellerName || raw.merchantName || 'Chrono24',
    media: null,
    c24: null,
    valore: null,   // valore di mercato (mediana)
    minimo: null,   // prezzo minimo per referenza
    annunci: 0,     // numero annunci della stessa referenza nel nostro campione
    img,                                   // foto vera dell'annuncio
    url: raw.listingUrl || null,           // link diretto all'annuncio
    title,
    style: styleOf(title),
    dial: '#12151d',
    date: true
  };
}

// Aggregati di mercato per MARCA + REFERENZA (mai mischiare marche o referenze "-").
// valore = mediana, minimo = prezzo più basso, annunci = quante inserzioni della stessa referenza.
function applyReferenceMedian(items) {
  const byKey = {};
  for (const it of items) {
    if (validRef(it.ref)) (byKey[it.brand + '|' + it.ref] ||= []).push(it.price);
  }
  const median = (arr) => { const a = [...arr].sort((x, y) => x - y); const m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2); };
  for (const it of items) {
    const key = it.brand + '|' + it.ref;
    if (validRef(it.ref) && byKey[key]) {
      const arr = byKey[key];
      const med = median(arr);
      it.media = med; it.c24 = med;
      it.valore = med;
      it.minimo = Math.min(...arr);
      it.annunci = arr.length;
    } else {
      it.media = null; it.c24 = null; it.valore = null; it.minimo = null; it.annunci = 0;
    }
  }
  return items;
}

async function main() {
  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });
  const runStart = new Date().toISOString();
  let all = [];
  for (const brand of BRANDS) {
    try { const items = await runBrand(brand); all = all.concat(items); console.log(`${brand}: ${items.length} annunci con foto`); }
    catch (e) { console.error(`${brand}: errore`, e.message); }
  }
  if (!all.length) { console.log('Nessun dato raccolto.'); return; }

  const seen = new Set();
  all = all.filter((it) => (seen.has(it.id) ? false : (seen.add(it.id), true)));
  applyReferenceMedian(all);
  const withMedian = all.filter((i) => i.media).length;
  console.log(`Totale Chrono24: ${all.length} annunci (${withMedian} con media di mercato per referenza).`);

  const rows = all.map((w) => ({
    id: w.id, source: 'chrono24', ref: w.ref, brand: w.brand,
    price_eur: w.price, ends_at: null, updated_at: runStart, payload: w
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('watch_listings').upsert(rows.slice(i, i + 500), { onConflict: 'id' });
    if (error) { console.error(error); process.exit(1); }
  }
  // Nessuna cancellazione automatica: gli annunci restano in catalogo finché non li togli tu.
  // Opzionale: imposta la variabile PRUNE_DAYS (es. 30) per rimuovere solo quelli non più visti
  // da N giorni (presumibilmente venduti o rimossi dalla fonte). Default 0 = non cancellare nulla.
  const pruneDays = parseInt(process.env.PRUNE_DAYS || '0', 10);
  if (pruneDays > 0) {
    const cutoff = new Date(Date.now() - pruneDays * 86400000).toISOString();
    const { error: delErr, count } = await sb.from('watch_listings').delete({ count: 'exact' })
      .eq('source', 'chrono24').lt('updated_at', cutoff);
    if (delErr) console.error('Prune Chrono24:', delErr.message);
    console.log(`Upsert completato: ${rows.length} annunci. Rimossi ${count ?? 0} non più visti da ${pruneDays} giorni.`);
  } else {
    console.log(`Upsert completato: ${rows.length} annunci aggiunti/aggiornati. Catalogo mantenuto (nessuna cancellazione).`);
  }
}

main();
