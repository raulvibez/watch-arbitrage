// GET /api/image?url=<url foto annuncio>
// Proxy immagini lato server: scarica la foto, aggira i blocchi anti-hotlink
// (header Referer) e la serve con cache. Solo https, solo content-type image/*.
export default async function handler(req, res) {
  const src = req.query.url;
  if (!src) { res.status(400).end('missing url'); return; }

  let u;
  try { u = new URL(src); } catch { res.status(400).end('bad url'); return; }
  if (u.protocol !== 'https:') { res.status(400).end('https only'); return; }

  try {
    const r = await fetch(u.href, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; WatchArbitrage/1.0)',
        'Referer': u.origin + '/',
        'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8'
      }
    });
    if (!r.ok) { res.status(r.status).end(); return; }
    const ct = r.headers.get('content-type') || 'image/jpeg';
    if (!ct.startsWith('image/')) { res.status(415).end('not an image'); return; }

    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable');
    res.status(200).send(buf);
  } catch (e) {
    res.status(502).end('upstream error');
  }
}
