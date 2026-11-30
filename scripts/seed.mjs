// Popola il database con gli annunci di esempio, così il sito mostra dati
// reali in Supabase fin dal primo deploy.
//   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... npm run seed
import { createClient } from '@supabase/supabase-js';
import { readFile } from 'node:fs/promises';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_KEY;
if (!url || !key) {
  console.error('Imposta SUPABASE_URL e SUPABASE_SERVICE_KEY.');
  process.exit(1);
}

const sb = createClient(url, key, { auth: { persistSession: false } });
const items = JSON.parse(
  await readFile(new URL('../data/listings.seed.json', import.meta.url), 'utf8')
);

const rows = items.map((w) => ({
  id: String(w.id),
  source: w.platform || 'seed',
  ref: w.ref,
  brand: w.brand,
  price_eur: null,
  ends_at: null,
  payload: w
}));

const { error } = await sb.from('watch_listings').upsert(rows, { onConflict: 'id' });
if (error) { console.error(error); process.exit(1); }
console.log(`Seed completato: ${rows.length} annunci.`);
