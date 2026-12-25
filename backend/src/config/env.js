import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';

const ROOT_ENV_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env');

function isLocalHost(value) {
  const host = String(value || '').trim().toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function loadRootEnv() {
  const isTestEnv = Boolean(process.env.NODE_TEST_CONTEXT) || process.env.NODE_ENV === 'test';
  if (isTestEnv || !fs.existsSync(ROOT_ENV_PATH)) return;

  try {
    const parsed = dotenv.parse(fs.readFileSync(ROOT_ENV_PATH, 'utf8'));
    const currentDbHost = process.env.DB_HOST;
    const overrideLocalDbDefaults =
      Boolean(parsed.DB_HOST) &&
      !isLocalHost(parsed.DB_HOST) &&
      (!currentDbHost || isLocalHost(currentDbHost));

    for (const [key, value] of Object.entries(parsed)) {
      if (key === 'PORT' && process.env.PORT) continue;
      if (process.env[key] === undefined) {
        process.env[key] = value;
      } else if (overrideLocalDbDefaults && key.startsWith('DB_')) {
        process.env[key] = value;
      }
    }
  } catch (err) {
    console.warn('[env] Failed to load root .env file:', err.message);
  }
}

loadRootEnv();

function readAppletProjectId() {
  try {
    const configPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return '';
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return typeof parsed?.projectId === 'string' ? parsed.projectId : '';
  } catch {
    return '';
  }
}

function parseOptionalBool(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', 'required'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off', 'disabled'].includes(normalized)) return false;
  return null;
}

function parseOptionalInt(value, fallback, min, max) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const num = Math.trunc(Number(value));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

const dbHost = process.env.DB_HOST || '127.0.0.1';
const explicitSsl = parseOptionalBool(process.env.DB_SSL);
const autoTidbSsl = /\.tidbcloud\.com$/i.test(dbHost);

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  dbConfigured: Boolean(process.env.DB_HOST),
  db: {
    host: dbHost,
    port: Number(process.env.DB_PORT || (autoTidbSsl ? 4000 : 3306)),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'havico',
    ssl: explicitSsl ?? autoTidbSsl,
    sslCa: process.env.DB_SSL_CA || '',
    connectTimeoutMs: Number(process.env.DB_CONNECT_TIMEOUT_MS || 10000),
  },
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || readAppletProjectId(),
    serviceAccountPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '',
    serviceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
  },
  ai: {
    provider: String(process.env.AI_PROVIDER || 'auto').trim().toLowerCase() || 'auto',
    fallbackEnabled: parseOptionalBool(process.env.AI_FALLBACK_ENABLED) ?? true,
    freeOnly: parseOptionalBool(process.env.AI_FREE_ONLY) ?? true,
    maxRetries: parseOptionalInt(process.env.AI_MAX_RETRIES, 2, 0, 5),
    requestTimeoutMs: parseOptionalInt(process.env.AI_REQUEST_TIMEOUT_MS, 60000, 5000, 180000),
    maxOutputTokens: parseOptionalInt(process.env.AI_MAX_OUTPUT_TOKENS, 4096, 256, 8192),
  },
};

export const isProd = env.nodeEnv === 'production';

function normalizePemCertificates(raw) {
  const text = String(raw || '').replace(/\\n/g, '\n').trim();
  if (!text) return [];
  const blocks = [];
  const re = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    const label = match[1].trim();
    const base64 = match[2].replace(/\s+/g, '');
    const wrapped = base64.match(/.{1,64}/g)?.join('\n') || base64;
    blocks.push(`-----BEGIN ${label}-----\n${wrapped}\n-----END ${label}-----`);
  }
  return blocks;
}

export function resolveSslConfig(dbConfig) {
  if (!dbConfig?.ssl) return undefined;
  const ssl = { minVersion: 'TLSv1.2', rejectUnauthorized: true };
  if (dbConfig.sslCa) {
    const rawCa = fs.existsSync(dbConfig.sslCa)
      ? fs.readFileSync(dbConfig.sslCa, 'utf8')
      : dbConfig.sslCa;
    const customCerts = normalizePemCertificates(rawCa);
    ssl.ca = customCerts.length
      ? [...tls.rootCertificates, ...customCerts]
      : rawCa.replace(/\\n/g, '\n');
  }
  return ssl;
}
