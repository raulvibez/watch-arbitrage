// Login a password per tutto il sito (Vercel Edge Middleware).
// Imposta la password nella variabile d'ambiente SITE_PASSWORD su Vercel.
export const config = { matcher: ['/((?!favicon.ico).*)'] };

export default function middleware(request) {
  const user = process.env.SITE_USER || 'horodex';
  const pass = process.env.SITE_PASSWORD;
  if (!pass) return; // se la password non è impostata, non blocca nulla (evita lockout)

  const auth = request.headers.get('authorization') || '';
  const expected = 'Basic ' + btoa(`${user}:${pass}`);
  if (auth === expected) return; // credenziali giuste → prosegui

  return new Response('Accesso riservato', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="HoroDex", charset="UTF-8"' }
  });
}
