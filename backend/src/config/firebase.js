import crypto from 'node:crypto';
import fs from 'node:fs';
import admin from 'firebase-admin';
import { env } from './env.js';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const CLOCK_SKEW_SECONDS = 60;
const MIN_REFRESH_INTERVAL_MS = 30_000;
const DEFAULT_CACHE_MS = 3_600_000;

let app;
let parsedServiceAccount;
let serviceAccountChecked = false;
let warnedInvalidServiceAccount = false;

let certCache = {
  certs: null,
  expiresAt: 0,
  fetchedAt: 0,
};

function isValidServiceAccount(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof value.project_id === 'string' &&
      typeof value.client_email === 'string' &&
      typeof value.private_key === 'string'
  );
}

function getServiceAccount() {
  if (serviceAccountChecked) return parsedServiceAccount;
  serviceAccountChecked = true;
  parsedServiceAccount = null;

  const { serviceAccountJson, serviceAccountPath } = env.firebase;
  if (serviceAccountJson) {
    try {
      const candidate = JSON.parse(serviceAccountJson);
      if (isValidServiceAccount(candidate)) {
        parsedServiceAccount = candidate;
        return parsedServiceAccount;
      }
      if (!warnedInvalidServiceAccount) {
        warnedInvalidServiceAccount = true;
        console.warn(
          'FIREBASE_SERVICE_ACCOUNT_JSON is missing required service account fields; falling back to public-key Firebase ID token verification.'
        );
      }
    } catch {
      if (!warnedInvalidServiceAccount) {
        warnedInvalidServiceAccount = true;
        console.warn(
          'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON; falling back to public-key Firebase ID token verification.'
        );
      }
    }
  }

  if (serviceAccountPath && fs.existsSync(serviceAccountPath)) {
    try {
      const candidate = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
      if (isValidServiceAccount(candidate)) {
        parsedServiceAccount = candidate;
        return parsedServiceAccount;
      }
    } catch {
      if (!warnedInvalidServiceAccount) {
        warnedInvalidServiceAccount = true;
        console.warn(
          'FIREBASE_SERVICE_ACCOUNT_PATH could not be parsed as valid service account JSON; falling back to public-key Firebase ID token verification.'
        );
      }
    }
  }

  return parsedServiceAccount;
}

export function firebaseAdminConfigured() {
  return Boolean(getServiceAccount());
}

/** Lazily initialised so the API can boot (e.g. for /health) before credentials exist. */
function firebaseApp() {
  if (!app) {
    const serviceAccount = getServiceAccount();
    if (!serviceAccount) {
      throw new Error(
        'Firebase Admin credentials missing. Set FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_SERVICE_ACCOUNT_JSON.'
      );
    }
    app = admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  }
  return app;
}

function decodeBase64Url(segment) {
  if (typeof segment !== 'string' || !segment || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error('Malformed token encoding');
  }
  return Buffer.from(segment, 'base64url');
}

function parseMaxAgeMs(cacheControlHeader) {
  if (!cacheControlHeader) return DEFAULT_CACHE_MS;
  const match = /max-age=(\d+)/i.exec(cacheControlHeader);
  if (!match) return DEFAULT_CACHE_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_CACHE_MS;
  return Math.min(seconds * 1000, 24 * 3_600_000);
}

async function fetchGooglePublicCerts(force = false) {
  const now = Date.now();
  if (!force && certCache.certs && now < certCache.expiresAt) {
    return certCache.certs;
  }
  if (force && certCache.certs && now - certCache.fetchedAt < MIN_REFRESH_INTERVAL_MS) {
    return certCache.certs;
  }

  const response = await fetch(GOOGLE_CERTS_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch Firebase public keys (${response.status})`);
  }
  const certs = await response.json();
  const maxAgeMs = parseMaxAgeMs(response.headers.get('cache-control'));
  certCache = {
    certs,
    fetchedAt: now,
    expiresAt: now + maxAgeMs,
  };
  return certs;
}

async function verifyIdTokenWithPublicKeys(token) {
  const projectId = env.firebase.projectId;
  if (!projectId) {
    throw new Error(
      'Firebase Admin credentials missing. Set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_PROJECT_ID.'
    );
  }

  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('Invalid token structure');
  const [headerB64, payloadB64, signatureB64] = parts;

  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8'));
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8'));
  const signature = decodeBase64Url(signatureB64);

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
    throw new Error('Invalid token header');
  }

  let certs = await fetchGooglePublicCerts(false);
  let pem = certs?.[header.kid];
  if (!pem) {
    certs = await fetchGooglePublicCerts(true);
    pem = certs?.[header.kid];
  }
  if (!pem || typeof pem !== 'string') {
    throw new Error('Unknown token signing key');
  }

  const publicKey = crypto.createPublicKey(pem);
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(publicKey, signature)) {
    throw new Error('Invalid token signature');
  }

  const now = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload?.aud !== projectId) throw new Error('Invalid token audience');
  if (payload?.iss !== expectedIssuer) throw new Error('Invalid token issuer');
  if (typeof payload?.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('Invalid token subject');
  }
  if (!Number.isFinite(payload?.exp) || payload.exp <= now - CLOCK_SKEW_SECONDS) {
    throw new Error('Token expired');
  }
  if (!Number.isFinite(payload?.iat) || payload.iat > now + CLOCK_SKEW_SECONDS) {
    throw new Error('Invalid token issued-at time');
  }
  if (
    payload?.auth_time !== undefined &&
    (!Number.isFinite(payload.auth_time) || payload.auth_time > now + CLOCK_SKEW_SECONDS)
  ) {
    throw new Error('Invalid token auth time');
  }

  return {
    ...payload,
    uid: payload.sub,
  };
}

/**
 * Verifies a Firebase ID token via firebase-admin when valid service account
 * credentials are configured, or via Google's official rotating x509 public
 * certificates for the configured Firebase project ID otherwise.
 */
export async function verifyFirebaseIdToken(token) {
  if (firebaseAdminConfigured()) {
    return firebaseAuth().verifyIdToken(token);
  }
  return verifyIdTokenWithPublicKeys(token);
}

export const firebaseAuth = () => admin.auth(firebaseApp());
export const firebaseMessaging = () => admin.messaging(firebaseApp());
