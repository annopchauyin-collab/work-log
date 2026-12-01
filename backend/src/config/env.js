import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../../.env');
dotenv.config({ path: rootEnvPath });
dotenv.config();

function resolveDirPath(rawDir, fallback) {
  const value = rawDir || fallback;
  return path.isAbsolute(value) ? value : path.resolve(process.cwd(), value);
}

export const env = {
  port: Number(process.env.PORT || 3001),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://worklog:worklog_dev_pass@localhost:5432/worklog_hub',
  gitCacheDir: resolveDirPath(process.env.GIT_CACHE_DIR, './data/git-cache'),
  appEncryptionKey:
    process.env.APP_ENCRYPTION_KEY ||
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  // Used only to bootstrap the first admin user when users table is empty
  authUsername: process.env.AUTH_USERNAME || 'admin',
  authPassword: process.env.AUTH_PASSWORD || 'admin1234',
  authSecret:
    process.env.AUTH_SECRET ||
    process.env.APP_ENCRYPTION_KEY ||
    'dev-fallback-session-secret-change-in-production',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 168),
  // v2 enforces BYOK per-user Gemini API Key; global key is intentionally removed
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.6-flash',
  geminiLiteModel: process.env.GEMINI_LITE_MODEL || 'gemini-3.5-flash-lite',
  geminiReviewModel: process.env.GEMINI_REVIEW_MODEL || '',
  geminiTimeoutMs: Number(process.env.GEMINI_TIMEOUT_MS || 120000),
  usdToThbRate: Number(process.env.USD_TO_THB_RATE || 35),
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  notifyChannels: String(process.env.NOTIFY_CHANNELS || 'fcm')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
  firebaseVapidPublicKey: process.env.FIREBASE_VAPID_PUBLIC_KEY || '',
  lokiBaseUrl: process.env.LOKI_BASE_URL || 'http://loki.monitoring.svc.cluster.local:3100',
  lokiTargetUsername: process.env.LOKI_TARGET_USERNAME || '',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  staticDir: process.env.STATIC_DIR || path.resolve(__dirname, '../../../frontend/dist'),
};

export function validateEnv() {
  if (!/^[0-9a-fA-F]{64}$/.test(env.appEncryptionKey)) {
    throw new Error('APP_ENCRYPTION_KEY must be a 64-character hex string (32 bytes).');
  }
  if (!env.databaseUrl.startsWith('postgres://') && !env.databaseUrl.startsWith('postgresql://')) {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URI (postgresql://...).');
  }
  if (
    env.isProd &&
    (!process.env.AUTH_PASSWORD || process.env.AUTH_PASSWORD === 'change-this-strong-password')
  ) {
    throw new Error('AUTH_PASSWORD must be configured to a strong password in production.');
  }
}
