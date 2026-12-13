import { supabaseError } from '../lib/supabase.js';

export function notFoundHandler(req, res) {
  res.status(404).json({ error: { code: 'not_found', message: `No route for ${req.method} ${req.path}` } });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err?.status && err?.code) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message } });
  }
  const mapped = supabaseError(err);
  if (mapped) return res.status(mapped.status).json({ error: { code: mapped.code, message: mapped.message } });
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body is too large.' } });
  }
  console.error('[rada] unhandled error:', err);
  return res.status(500).json({ error: { code: 'internal_error', message: 'Unexpected server error.' } });
}
