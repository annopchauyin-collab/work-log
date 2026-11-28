import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../../.env');
dotenv.config({ path: rootEnvPath });
dotenv.config();

function resolveDbPath(rawUrl) {
  const cleaned = (rawUrl || 'file:./data/worklog.db').replace(/^file:/, '');
  return path.isAbsolute(cleaned) ? cleaned : path.resolve(process.cwd(), cleaned);
}

function resolveDirPath(rawDir, fallback) {
  const value = rawDir || fallback;
  return path.isAbsolute(value) ? value : path.resolve(process.cwd(), value);
}

export const env = {
  port: Number(process.env.PORT || 3001),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  dbPath: resolveDbPath(process.env.DATABASE_URL),
  gitCacheDir: resolveDirPath(process.env.GIT_CACHE_DIR, './data/git-cache'),
  appEncryptionKey:
    process.env.APP_ENCRYPTION_KEY ||
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  authUsername: process.env.AUTH_USERNAME || 'admin',
  authPassword: process.env.AUTH_PASSWORD || 'admin1234',
  authSecret:
    process.env.AUTH_SECRET ||
    process.env.APP_ENCRYPTION_KEY ||
    'dev-fallback-session-secret-change-in-production',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 168),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.6-flash',
  geminiLiteModel: process.env.GEMINI_LITE_MODEL || 'gemini-3.5-flash-lite',
  geminiReviewModel: process.env.GEMINI_REVIEW_MODEL || '',
  geminiTimeoutMs: Number(process.env.GEMINI_TIMEOUT_MS || 60000),
  usdToThbRate: Number(process.env.USD_TO_THB_RATE || 35),
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChatAdminId: process.env.TELEGRAM_CHAT_ADMIN_ID || '',
  notifyChannels: String(process.env.NOTIFY_CHANNELS || 'fcm,telegram')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
  firebaseVapidPublicKey: process.env.FIREBASE_VAPID_PUBLIC_KEY || '',
  webhookApiKey: process.env.WEBHOOK_API_KEY || '',
  lokiUrl: process.env.LOKI_URL || 'http://loki:3100',
  lokiQuery: process.env.LOKI_QUERY || '{container="eqm-app"}',
  lokiTimeoutMs: Number(process.env.LOKI_TIMEOUT_MS || 30000),
  lokiLimit: Number(process.env.LOKI_LIMIT || 50000),
  lokiAiModel: process.env.LOKI_AI_MODEL || 'gemini-3.8-flash',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  staticDir: process.env.STATIC_DIR || path.resolve(__dirname, '../../../frontend/dist'),
};

export function validateEnv() {
  if (!/^[0-9a-fA-F]{64}$/.test(env.appEncryptionKey)) {
    throw new Error('APP_ENCRYPTION_KEY must be a 64-character hex string (32 bytes).');
  }
  if (env.isProd && (!process.env.AUTH_PASSWORD || process.env.AUTH_PASSWORD === 'change-this-strong-password')) {
    throw new Error('AUTH_PASSWORD must be configured to a strong password in production.');
  }
}
