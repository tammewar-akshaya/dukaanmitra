import dotenv from 'dotenv';
import cors from 'cors';
import express from 'express';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApiRouter } from './routes.js';
import { createGoogleAuthRouter } from './routes/googleAuth.js';

// Load server/.env reliably whether started from repo root or from server/.
dotenv.config({ path: fileURLToPath(new URL('./.env', import.meta.url)) });

// Validate an origin against CLIENT_URL (supports comma-separated values and localhost:* in dev).
export function isOriginAllowed(origin) {
  if (!origin) return true;
  const allowedOrigins = (process.env.CLIENT_URL || 'http://localhost:*')
    .split(',')
    .map((o) => o.trim().replace(/^["']|["']$/g, '').replace(/\/+$/, ''))
    .filter(Boolean);

  const allowAnyLocalhost =
    process.env.NODE_ENV !== 'production' ||
    allowedOrigins.includes('http://localhost:*');

  const normalized = origin.trim().replace(/\/+$/, '');
  if (allowedOrigins.includes('*') || allowedOrigins.includes(normalized)) return true;
  if (allowAnyLocalhost && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalized)) {
    return true;
  }
  return false;
}

export function createApp(routeDeps) {
  const app = express();

  // Trust Render / reverse proxy headers so express-rate-limit uses client IP cleanly.
  app.set('trust proxy', 1);

  const corsOptions = {
    origin(origin, callback) {
      const ok = isOriginAllowed(origin);
      if (!ok && origin) {
        console.warn(`CORS blocked origin: "${origin}"`);
      }
      return callback(null, ok);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: false,
  };

  app.use(cors(corsOptions));
  app.options(/.*/, cors(corsOptions));

  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'dukaanmitra-server' });
  });

  app.use('/api/google', createGoogleAuthRouter(routeDeps?.googleAuthDeps));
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

export function startServer() {
  const port = Number(process.env.PORT) || 5001;
  const app = createApp();
  return app.listen(port, '0.0.0.0', () => {
    console.log(`DukaanMitra server listening on port ${port}`);
  });
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  startServer();
}
