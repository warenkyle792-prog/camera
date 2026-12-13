import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import routes from './routes/index.js';
import { config } from './config.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';

const app = express();

app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(
  cors({
    origin: config.corsOrigin.split(',').map((s) => s.trim()).filter(Boolean),
    credentials: false,
  })
);
app.use(express.json({ limit: '8mb' }));

app.use((req, res, next) => {
  res.setHeader('X-RADA-Service', 'rada-ai-vision');
  next();
});

app.use('/api', apiLimiter, routes);
app.use('/api', notFoundHandler);
app.use(errorHandler);

if (!config.ready) {
  console.error('[rada] Server started WITHOUT database configuration. API calls will fail.');
}

app.listen(config.port, '0.0.0.0', () => {
  console.log(`[rada] RADA AI VISION API listening on http://0.0.0.0:${config.port}`);
  console.log(`[rada] Supabase: ${config.supabaseUrl || '(unset)'}`);
});

export default app;
