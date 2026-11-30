# Global Watch Arbitrage

Web app per la comparazione prezzi e l'arbitraggio di orologi di lusso: per ogni
annuncio calcola il costo reale chiavi in mano (dazi + IVA + spedizione) e il
margine rispetto alla media di mercato / Chrono24. **Stack 100% gratuito.**

Il sito funziona subito con i dati di esempio e si popola con i tuoi non appena
colleghi il database e lo scraper.

## Architettura

```
index.html (front-end statico)
      │  fetch
      ▼
/api/watches  ──►  Supabase (tabella watch_listings)
/api/image    ──►  proxy foto annunci (aggira anti-hotlink)
      ▲
      │  upsert periodico
scripts/scrape.mjs  ◄── GitHub Actions (cron, gratis)
```

- **Front-end** — `index.html`: calcolo landed cost, margini, semaforo,
  filtro autenticità, 4 tab, Max Hammer Bid. Tassi di cambio live e gratuiti
  via `api.frankfurter.app`.
- **`/api/watches`** — legge gli annunci dal database.
- **`/api/image`** — proxy immagini lato server.
- **`scripts/seed.mjs`** — carica i dati di esempio nel database.
- **`scripts/scrape.mjs`** — template di scraper da completare con le tue fonti.
- **`.github/workflows/scrape.yml`** — esegue lo scraper a intervalli, gratis.

## Costo: €0

| Servizio | Piano | Costo |
| --- | --- | --- |
| Vercel (hosting + /api) | Hobby | gratis |
| Supabase (Postgres) | Free | gratis |
| GitHub Actions (scraper) | Free | gratis |
| Frankfurter (tassi di cambio) | pubblico | gratis |

Dominio dedicato opzionale (~€10/anno); altrimenti usi il sottodominio
`*.vercel.app`.

## Setup passo-passo

### 1. Database (Supabase)
1. Crea un progetto su [supabase.com](https://supabase.com) (piano Free).
2. SQL Editor → incolla `supabase/schema.sql` → **Run**.
3. Project Settings → API: copia `Project URL` e la chiave `service_role`.

### 2. Deploy del sito (Vercel)
1. Carica questa cartella su un repo GitHub.
2. Su [vercel.com](https://vercel.com) → **New Project** → importa il repo
   (framework preset: **Other**).
3. Settings → Environment Variables:
   - `SUPABASE_URL` = il Project URL
   - `SUPABASE_SERVICE_KEY` = la chiave `service_role`
4. **Deploy**. Il sito è online.

### 3. Carica i dati di esempio
In locale (o da qualsiasi macchina con Node):
```bash
npm install
SUPABASE_URL=... SUPABASE_SERVICE_KEY=... npm run seed
```
Ricarica il sito: ora legge gli annunci dal database.

### 4. Aggiornamento automatico dal mercato (opzionale)
1. Repo GitHub → Settings → Secrets and variables → Actions → aggiungi
   `SUPABASE_URL` e `SUPABASE_SERVICE_KEY`.
2. Apri `scripts/scrape.mjs` e completa `SEARCHES` e i selettori con le **tue
   fonti autorizzate** (leggi l'avviso in cima al file).
3. Il workflow in `.github/workflows/scrape.yml` gira ogni 6 ore e aggiorna il
   database. Lo lanci anche a mano dalla tab **Actions**.

## ⚠️ Scraping: nota importante

Molti marketplace e case d'aste **vietano lo scraping** nei propri Termini di
Servizio e usano protezioni anti-bot. Raccogliere i loro annunci può comportare
blocchi e responsabilità legali. Valuta i ToS di ogni fonte (ed eventualmente un
legale) prima di attivare lo scraper. Le foto sono di terzi: vanno mostrate via
proxy e linkando alla fonte, non ripubblicate come proprie. Lo scraper qui è un
template volutamente privo di fonti preconfigurate.

## Struttura dati (`watch_listings.payload`)

Oggetto per annuncio: `brand, model, ref, year, country, cur, price, type,
fullSet, cert, platform, media, c24, img, url, title, style, dial`, più i campi
asta (`premium, currentBid, endsIn, estMin, estMax, bidCount, reserve`).
Vedi `lib/normalize.js`.
