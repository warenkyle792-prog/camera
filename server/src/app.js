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

// The two signalling polls run at their own client-controlled cadence and are
// rate-limited separately; putting them behind the general limiter let normal
// app traffic push the camera link over the limit and break the connection.
const SIGNAL_PATHS = new Set(['/api/phone/signal', '/api/phone/device/signal']);
app.use('/api', (req, res, next) => {
  const path = String(req.originalUrl || req.url).split('?')[0];
  if (SIGNAL_PATHS.has(path)) return next();
  return apiLimiter(req, res, next);
}, routes);
app.use('/api', notFoundHandler);
app.use(errorHandler);

if (!config.ready) {
  console.error('[rada] Started WITHOUT database configuration. API calls will fail.');
}

export default app;
