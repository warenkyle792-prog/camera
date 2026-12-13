// Vercel serverless entry for the whole /api surface.
//
// The `api/` directory only guarantees one-segment routes (`api/hello.js` ->
// `/api/hello`), so vercel.json rewrites `/api/:path*` to
// `/api/index?__p=:path*` and we put the real path back on `req.url` before
// handing the request to Express. Express therefore still sees
// `/api/employees/123` exactly as it does in local development.
import app from '../server/src/app.js';

const MOUNT = '/api/index';

export default function handler(req, res) {
  const qIndex = req.url.indexOf('?');
  const pathname = qIndex === -1 ? req.url : req.url.slice(0, qIndex);
  const search = qIndex === -1 ? '' : req.url.slice(qIndex + 1);

  if (pathname === MOUNT) {
    const params = new URLSearchParams(search);
    const rest = params.get('__p');
    params.delete('__p');
    const remaining = params.toString();

    // `rest` is absent for a direct hit on /api/index, and contains the raw
    // `:path*` placeholder if a future config change stops the substitution.
    const usable = rest !== null && rest.length > 0 && !rest.includes('*') && !rest.includes(':');
    const rebuilt = usable ? `/api/${rest.replace(/^\/+/, '')}` : '/api/';
    req.url = rebuilt + (remaining ? `?${remaining}` : '');
  }

  return app(req, res);
}
