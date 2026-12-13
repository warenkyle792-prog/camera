import app from './app.js';
import { config } from './config.js';

// Local entry point. Serverless hosts (Vercel) import ./app.js instead and
// must never reach this file, otherwise a port would be bound at import time.
app.listen(config.port, '0.0.0.0', () => {
  console.log(`[rada] RADA AI VISION API listening on http://0.0.0.0:${config.port}`);
  console.log(`[rada] Supabase: ${config.supabaseUrl || '(unset)'}`);
});
