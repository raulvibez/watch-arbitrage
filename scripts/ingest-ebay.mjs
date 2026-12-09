// Connettore eBay (memo23/ebay-search-scraper-ppe) → Supabase.
// Prende annunci eBay (buy-now + aste), li abbina al prezzo di rivendita Chrono24
// per MARCA + referenza, e li scrive in watch_listings con source='ebay'.
//
// Variabili d'ambiente richieste (già presenti come secret GitHub):
//   APIFY_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_KEY
//   MAX_PER_BRAND (opzionale, default 20)
//   EBAY_MARKET   (opzionale, default "ebay.com")
import { createClient } from '@supabase/supabase-js';

const EBAY_ACTOR = 'memo23~ebay-search-scraper-ppe';
const { SUPABASE_URL, SUPABASE_SERVICE_KEY,
        MAX_PER_BRAND = '20', EBAY_MARKET = 'ebay.com' } = process.env;

// Pool di token Apify: usa APIFY_TOKEN e, se presenti, APIFY_TOKEN_2 / APIFY_TOKEN_3.
// Quando un token esaurisce il credito, lo scraper passa automaticamente al successivo.
const TOKENS = [process.env.APIFY_TOKEN, process.env.APIFY_TOKEN_2, process.env.APIFY_TOKEN_3].filter(Boolean);
if (!TOKENS.length) { console.error('Manca APIFY_TOKEN'); process.exit(1); }
for (const [k, v] of Object.entries({ SUPABASE_URL, SUPABASE_SERVICE_KEY })) {
  if (!v) { console.error(`Manca la variabile ${k}`); process.exit(1); }
}

const BRANDS = [
  'Rolex', 'Omega', 'Patek Philippe', 'Audemars Piguet', 'Cartier',
  'Vacheron Constantin', 'Jaeger-LeCoultre', 'Tudor', 'Breitling',
  'IWC', 'TAG Heuer', 'Longines', 'Panerai'
];
// marche estranee (spesso infilate nei titoli): se compaiono, l'annuncio NON è della marca cercata
const OFF_BRANDS = [
  'bulova', 'seiko', 'citizen', 'invicta', 'timex', 'fossil', 'casio', 'orient',
  'swatch', 'guess', 'armani', 'emporio', 'diesel', 'michael kors', 'festina',
  'sekonda', 'accurist', 'daniel wellington', 'mvmt', 'shinola', 'stuhrling',
  'lorus', 'pulsar', 'skagen', 'nixon', 'vostok'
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

// L'annuncio è davvero della marca cercata?  (scarta i mismatch tipo "Cartier Bulova…")
function brandOk(title, brand) {
  const t = (title || '').toLowerCase();
  if (OFF_BRANDS.some((b) => t.includes(b))) return false;        // marca estranea presente → scarta
  let first = null, pos = Infinity;
  for (const b of BRANDS) { const i = t.indexOf(b.toLowerCase()); if (i >= 0 && i < pos) { pos = i; first = b; } }
  if (first && first.toLowerCase() !== brand.toLowerCase()) return false; // la prima marca del titolo è un'altra → scarta
  return true;
}

// Famiglie di modello (per stima quando manca la referenza esatta). Specifiche prima delle generiche.
const FAMILIES = [
  'royal oak offshore', 'oyster perpetual', 'lady-datejust', 'sea-dweller', 'yacht-master', 'sky-dweller',
  'day-date', 'gmt-master', 'gmt master', 'air-king', 'ballon bleu', 'planet ocean', 'aqua terra', 'de ville',
  'black bay', 'hydroconquest', 'portugieser', 'superocean', 'chronomat', 'navitimer', 'aquatimer', 'da vinci',
  'portofino', 'ingenieur', 'speedmaster', 'seamaster', 'constellation', 'submariner', 'datejust', 'daytona',
  'explorer', 'milgauss', 'cellini', 'nautilus', 'aquanaut', 'calatrava', 'royal oak', 'santos', 'panthere',
  'pasha', 'overseas', 'patrimony', 'traditionnelle', 'fiftysix', 'historiques', 'reverso', 'polaris',
  'master control', 'pelagos', 'ranger', 'avenger', 'premier', 'top time', 'carrera', 'monaco', 'aquaracer',
  'formula 1', 'autavia', 'hydroconquest', 'conquest', 'heritage', 'dolcevita', 'luminor', 'radiomir',
  'submersible', 'tank', 'master', 'pilot', 'spirit'
];
function familyKey(text) { const t = (text || '').toLowerCase(); for (const f of FAMILIES) { if (t.includes(f)) return f; } return null; }

// Aggregati Chrono24 dai dati in DB:
//   map  'marca|REF'      -> {valore, minimo, annunci}  (referenza esatta)
//   fam  'marca|famiglia' -> {valore, minimo, annunci}  (stima per famiglia di modello)
async function loadChrono24Refs() {
  const { data, error } = await sb.from('watch_listings').select('payload').eq('source', 'chrono24').limit(5000);
  if (error) { console.error('Lettura Chrono24 fallita:', error.message); return { map: {}, refsByBrand: {}, fam: {} }; }
  const map = {};             // 'marca|REF' -> {valore, minimo, annunci}
  const refsByBrand = {};     // marca -> Set(REF)
  const famBuckets = {};      // 'marca|famiglia' -> [prezzi]
  for (const r of (data || [])) {
    const p = r.payload; const ref = (p.ref || '').toUpperCase();
    const valore = p.valore || p.c24 || p.media;
    const b = (p.brand || '').toLowerCase();
    if (ref && ref !== '-' && ref.length >= 4 && valore) {
      map[b + '|' + ref] = { valore, minimo: p.minimo || valore, annunci: p.annunci || 1 };
      (refsByBrand[b] ||= new Set()).add(ref);
    }
    if (p.price > 0) {
      const fk = familyKey((p.model || '') + ' ' + (p.title || ''));
      if (fk) (famBuckets[b + '|' + fk] ||= []).push(p.price);
    }
  }
  const median = (arr) => { const a = [...arr].sort((x, y) => x - y); const m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2); };
  const fam = {};
  for (const k in famBuckets) { const arr = famBuckets[k]; fam[k] = { valore: median(arr), minimo: Math.min(...arr), annunci: arr.length }; }
  // referenze più lunghe prima: match più specifico
  for (const b in refsByBrand) refsByBrand[b] = [...refsByBrand[b]].sort((a, c) => c.length - a.length);
  return { map, refsByBrand, fam };
}

async function runBrand(brand) {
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
  for (let i = 0; i < TOKENS.length; i++) {
    const url = `https://api.apify.com/v2/acts/${EBAY_ACTOR}/run-sync-get-dataset-items?token=${TOKENS[i]}`;
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.ok) { const items = await r.json(); return Array.isArray(items) ? items : []; }
    if ([401, 402, 403, 429].includes(r.status)) { console.warn(`${brand}: token #${i + 1} esaurito/limite (HTTP ${r.status}), provo il successivo`); continue; }
    console.error(`${brand}: HTTP ${r.status}`); return [];
  }
  console.error(`${brand}: tutti i token esauriti`); return [];
}

function normalize(raw, brand, idx) {
  const title = raw.title || brand;
  if (!brandOk(title, brand)) return null;                         // marca non coerente → scarta
  const priceOrig = parsePrice(raw.priceValue ?? raw.price);
  if (priceOrig <= 0) return null;
  const img = raw.image || (Array.isArray(raw.images) ? raw.images[0] : null) || null;
  if (!img) return null;                                           // niente foto → scarta (richiesta utente)
  const cur = (raw.currency || 'USD').toUpperCase();
  const priceEUR = Math.round(priceOrig * (FX[cur] || 1));
  const T = title.toUpperCase().replace(/\s+/g, '');
  const b = brand.toLowerCase();
  // referenza + aggregati: SOLO referenze della stessa marca (niente contaminazione tra marche)
  let ref = '-', agg = null;
  for (const R of (idx.refsByBrand[b] || [])) { if (T.includes(R)) { ref = R; agg = idx.map[b + '|' + R]; break; } }
  if (ref === '-') {
    const ex = refFromText(title);
    if (ex) { ref = ex.toUpperCase(); agg = idx.map[b + '|' + ref] || null; }
  }
  // Nessuna media per referenza esatta → stima per famiglia di modello (valore di mercato indicativo).
  if (!agg) {
    const fk = familyKey(title);
    if (fk && idx.fam && idx.fam[b + '|' + fk]) {
      agg = { valore: idx.fam[b + '|' + fk].valore, minimo: null, annunci: 0 }; // minimo null/annunci 0 → lato sito "Sotto Stima"
    }
  }
  const c24 = agg ? agg.valore : null;
  const isAuction = /auction/i.test(raw.buyingFormat || '');
  const country = (raw.sellerCountry || raw.itemLocation || MARKET_COUNTRY[EBAY_MARKET] || 'US');
  const cc = typeof country === 'string' && country.length === 2 ? country.toUpperCase() : (MARKET_COUNTRY[EBAY_MARKET] || 'US');
  return {
    id: `ebay-${raw.itemId || hash(raw.url || title)}`,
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
    seller: raw.sellerName || raw.seller || 'eBay',
    media: c24,
    c24: c24,
    valore: agg ? agg.valore : null,
    minimo: agg ? agg.minimo : null,
    annunci: agg ? agg.annunci : 0,
    img,
    url: raw.url || null,
    title,
    style: styleOf(title),
    dial: '#12151d',
    date: true
  };
}

async function main() {
  const runStart = new Date().toISOString();
  const idx = await loadChrono24Refs();
  const refCount = Object.keys(idx.map).length;
  console.log(`Riferimenti Chrono24 (marca|ref) caricati: ${refCount}`);

  let all = [];
  for (const brand of BRANDS) {
    try {
      const raws = await runBrand(brand);
      const items = raws.map((r) => normalize(r, brand, idx)).filter(Boolean);
      all = all.concat(items);
      const withRef = items.filter((i) => i.media).length;
      console.log(`${brand}: ${items.length} annunci validi (${withRef} con media Chrono24)`);
    } catch (e) { console.error(`${brand}: errore`, e.message); }
  }
  if (!all.length) { console.log('Nessun dato eBay raccolto.'); return; }

  const seen = new Set();
  all = all.filter((it) => (seen.has(it.id) ? false : (seen.add(it.id), true)));

  const rows = all.map((w) => ({
    id: w.id, source: 'ebay', ref: w.ref, brand: w.brand,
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
      .eq('source', 'ebay').lt('updated_at', cutoff);
    if (delErr) console.error('Prune eBay:', delErr.message);
    console.log(`Upsert eBay completato: ${rows.length} annunci. Rimossi ${count ?? 0} non più visti da ${pruneDays} giorni.`);
  } else {
    console.log(`Upsert eBay completato: ${rows.length} annunci aggiunti/aggiornati. Catalogo mantenuto (nessuna cancellazione).`);
  }
}

main();
