// Vercel serverless entry: one catch-all function for the whole /api surface.
// api/[...path].js maps to /api/*, so Express receives the original URL
// (e.g. /api/employees) and its own '/api' router matches unchanged.
import app from '../server/src/app.js';

export default app;
