// ─────────────────────────────────────────────────────────────────────────────
// SCRAPER — TEMPLATE DA COMPLETARE
//
//  ⚠️  LEGGI PRIMA DI USARE
//  La maggior parte dei marketplace e delle case d'aste VIETA lo scraping nei
//  propri Termini di Servizio e protegge le pagine con anti-bot (Cloudflare,
//  captcha). Usare questo script contro quei siti può comportare blocchi e
//  responsabilità legali. Valuta i ToS di ogni fonte (ed eventualmente un
//  legale) prima di attivarlo. Le foto degli annunci sono di terzi: mostrale
//  tramite /api/image e linkando alla fonte, non ripubblicarle come tue.
//
//  Questo file fornisce solo la PLUMBING (browser → parsing → normalizzazione →
//  upsert). I selettori specifici del sito li inserisci tu, consapevolmente.
// ─────────────────────────────────────────────────────────────────────────────
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';
import { normalize, isAuthentic } from '../lib/normalize.js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_KEY;
if (!url || !key) { console.error('Imposta SUPABASE_URL e SUPABASE_SERVICE_KEY.'); process.exit(1); }
const sb = createClient(url, key, { auth: { persistSession: false } });

// Le ricerche da monitorare. Inserisci qui gli URL delle TUE fonti autorizzate.
const SEARCHES = [
  // { source: 'MiaFonte', url: 'https://esempio.tld/ricerca?q=rolex+submariner' },
];

async function scrapeOne(page, job) {
  await page.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 30000 });

  // ►► DA COMPLETARE: adatta i selettori alla pagina della tua fonte.
  const rawItems = await page.evaluate(() => {
    const out = [];
    // document.querySelectorAll('.listing-card').forEach(el => {
    //   out.push({
    //     ref:   el.querySelector('.ref')?.textContent?.trim(),
    //     brand: el.querySelector('.brand')?.textContent?.trim(),
    //     model: el.querySelector('.model')?.textContent?.trim(),
    //     price: parseFloat(el.querySelector('.price')?.textContent?.replace(/[^0-9.]/g,'')),
    //     currency: 'EUR',
    //     imageUrl: el.querySelector('img')?.src,
    //     link: el.querySelector('a')?.href,
    //     title: el.querySelector('.title')?.textContent?.trim()
    //   });
    // });
    return out;
  });

  return rawItems.map((r) => normalize({ ...r, source: job.source }));
}

async function main() {
  if (SEARCHES.length === 0) {
    console.log('Nessuna ricerca configurata in SEARCHES — niente da fare.');
    console.log('Aggiungi le tue fonti e i selettori, poi riattiva lo scheduling.');
    return; // esce con successo: il cron di GitHub Actions non fallisce
  }

  const browser = await chromium.launch();
  const page = await browser.newPage();
  let all = [];
  for (const job of SEARCHES) {
    try {
      const items = await scrapeOne(page, job);
      all = all.concat(items);
      console.log(`${job.source}: ${items.length} annunci`);
    } catch (e) {
      console.error(`${job.source}: errore`, e.message);
    }
  }
  await browser.close();

  const clean = all.filter(isAuthentic);
  if (clean.length === 0) { console.log('Nessun annuncio valido.'); return; }

  const rows = clean.map((w) => ({
    id: w.id, source: w.platform, ref: w.ref, brand: w.brand,
    price_eur: w.price || null, ends_at: null, updated_at: new Date().toISOString(), payload: w
  }));

  const { error } = await sb.from('watch_listings').upsert(rows, { onConflict: 'id' });
  if (error) { console.error(error); process.exit(1); }
  console.log(`Upsert: ${rows.length} annunci (${all.length - clean.length} scartati dal filtro autenticità).`);
}

main();
