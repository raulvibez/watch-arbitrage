// Normalizzazione annunci + filtro autenticità.
// Usato dallo scraper (scripts/scrape.mjs) prima dell'upsert nel database.

export const BLACKLIST = [
  'replica', 'clone', 'superclone', 'aaa', 'homage', 'omaggio', 'fake', 'style',
  'tribute', 'mod', 'seiko mod', 'custom', 'aftermarket', 'franken', 'box only',
  'solo scatola', 'papers only', 'solo garanzia', 'bracciale', 'cinturino',
  'quadrante', 'lunetta', 'ghiera', 'movimento', 'ricambi', 'parts',
  'non funzionante', 'for repair'
];

// true se l'annuncio supera il filtro: nessuna parola in blacklist nel titolo
// e prezzo non anomalo (>= 30% del riferimento di mercato).
export function isAuthentic(p) {
  const t = (p.title || '').toLowerCase();
  if (BLACKLIST.some((k) => t.includes(k))) return false;
  const ref = p.media || p.c24;
  if (ref && p.price > 0 && p.price < ref * 0.30) return false;
  return true;
}

// Converte un oggetto "grezzo" (comunque sia fatto l'output del tuo scraper)
// nella forma che il front-end si aspetta. Adatta le chiavi di `raw` alle tue.
export function normalize(raw) {
  const styleGuess = guessStyle(`${raw.brand || ''} ${raw.model || ''}`);
  return {
    id: String(raw.id ?? `${raw.source || 'src'}-${raw.ref || ''}-${raw.listingId || Math.random().toString(36).slice(2)}`),
    brand: raw.brand || 'Sconosciuto',
    model: raw.model || '',
    ref: raw.ref || '-',
    year: Number(raw.year) || null,
    country: (raw.country || 'IT').toUpperCase(),
    cur: (raw.currency || raw.cur || 'EUR').toUpperCase(),
    price: Number(raw.price) || 0,
    type: raw.type || 'buy_now', // buy_now | auction_urgent | auction_scheduled | hidden_bid
    fullSet: !!raw.fullSet,
    cert: !!raw.cert,
    platform: raw.platform || raw.source || 'Web',
    media: Number(raw.media) || null,  // media di mercato (€)
    c24: Number(raw.c24) || null,      // quotazione Chrono24 (€)
    img: raw.img || raw.imageUrl || (raw.images && raw.images[0]) || raw.thumbnail || null,
    url: raw.url || raw.link || null,  // URL diretto dell'annuncio
    title: raw.title || `${raw.brand || ''} ${raw.model || ''} ${raw.ref || ''}`.trim(),
    style: raw.style || styleGuess,
    dial: raw.dial || '#12151d',
    date: raw.date ?? true,
    // campi asta (opzionali)
    premium: raw.premium ?? undefined,
    currentBid: raw.currentBid ?? undefined,
    endsIn: raw.endsIn ?? undefined,     // ms relativi, oppure usa ends_at nel DB
    estMin: raw.estMin ?? undefined,
    estMax: raw.estMax ?? undefined,
    bidCount: raw.bidCount ?? undefined,
    reserve: raw.reserve ?? undefined
  };
}

function guessStyle(s) {
  s = s.toLowerCase();
  if (/(submariner|sea-?dweller|seamaster|diver|pelagos|submersible|fifty)/.test(s)) return 'diver';
  if (/(daytona|speedmaster|chrono|navitimer|carrera|big bang)/.test(s)) return 'chrono';
  if (/(gmt|explorer ii)/.test(s)) return 'gmt';
  if (/(nautilus|royal oak|overseas|aquanaut|integral)/.test(s)) return 'integrated';
  if (/(pilot|luminor|mark x|flieger)/.test(s)) return 'pilot';
  return 'dress';
}
