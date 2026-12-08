import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { createApiRouter } from './routes.js';

export function createApp(routeDeps) {
  const app = express();

  const allowedOrigins = (
    process.env.CLIENT_URL || 'http://localhost:*'
  )
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const allowAnyLocalhost =
    process.env.NODE_ENV !== 'production' ||
    allowedOrigins.includes('http://localhost:*');

  function isOriginAllowed(origin) {
    if (!origin) return true;
    const normalized = origin.replace(/\/+$/, '');
    if (allowedOrigins.includes(normalized)) return true;
    if (allowAnyLocalhost && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalized)) {
      return true;
    }
    return false;
  }

  app.use(
    cors({
      origin(origin, callback) {
        // Allow non-browser clients (curl/healthchecks), CLIENT_URL origins, and localhost:* in dev.
        return callback(null, isOriginAllowed(origin));
      },
      credentials: false,
    })
  );

  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'dukaanmitra-server' });
  });

  app.use('/api', createApiRouter(routeDeps));

  app.use((err, _req, res, _next) => {
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File size exceeds the 8 MB limit.' });
    }
    const status = err?.status || 500;
    const payload = {
      error: err?.message || 'Internal server error',
    };
    if (err?.code) payload.code = err.code;
    if (err?.retryLog) payload.retryLog = err.retryLog;
    return res.status(status).json(payload);
  });

  return app;
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll('\\', '/').split('/').pop());
if (isDirectRun) {
  const port = Number(process.env.PORT) || 5001;
  const app = createApp();
  app.listen(port, () => {
    console.log(`DukaanMitra server listening on port ${port}`);
  });
}
