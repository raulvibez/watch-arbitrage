import { createClient } from '@supabase/supabase-js';

// GET /api/watches  → elenco annunci normalizzati (payload) dal database.
// Fail-soft: se il DB non è configurato o va in errore, risponde [] e il
// front-end mostra i dati seed inclusi nella pagina.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    res.status(200).json([]);
    return;
  }

  try {
    const sb = createClient(url, key, { auth: { persistSession: false } });
    const { data, error } = await sb
      .from('watch_listings')
      .select('payload')
      .order('updated_at', { ascending: false })
      .limit(2000);
    if (error) throw error;
    res.status(200).json((data || []).map((r) => r.payload));
  } catch (e) {
    res.status(200).json([]); // non rompere mai la home
  }
}
