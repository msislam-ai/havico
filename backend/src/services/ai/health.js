import { AI_ERROR_CODES, redactSecrets } from './types.js';

const COOLDOWN_MS_BY_CODE = {
  [AI_ERROR_CODES.RATE_LIMITED]: 30_000,
  [AI_ERROR_CODES.QUOTA_EXHAUSTED]: 5 * 60_000,
  [AI_ERROR_CODES.AUTH_ERROR]: 10 * 60_000,
  [AI_ERROR_CODES.PROVIDER_OUTAGE]: 60_000,
  [AI_ERROR_CODES.NETWORK_ERROR]: 45_000,
  [AI_ERROR_CODES.TIMEOUT]: 30_000,
  [AI_ERROR_CODES.UNSUPPORTED_MODEL]: 10 * 60_000,
  [AI_ERROR_CODES.FREE_ONLY_BLOCKED]: 30 * 60_000,
};

function createEntry(key) {
  const [provider, model] = key.split('::');
  return {
    provider,
    model: model || null,
    status: 'unknown', // healthy | degraded | cooldown | unavailable | unknown
    last_success_at: null,
    last_error_at: null,
    last_error: null,
    last_error_code: null,
    last_latency_ms: null,
    last_tokens: null,
    cooldown_until: 0,
    consecutive_failures: 0,
    total_requests: 0,
    total_successes: 0,
    total_failures: 0,
    quota_errors: 0,
    tool_calling_supported: null,
  };
}

const targetHealth = new Map();

function getKey(provider, model = '') {
  return `${provider}::${model || ''}`;
}

function getOrCreate(provider, model = '') {
  const key = getKey(provider, model);
  if (!targetHealth.has(key)) targetHealth.set(key, createEntry(key));
  return targetHealth.get(key);
}

export function resetHealthState() {
  targetHealth.clear();
}

export function clearExpiredCooldowns() {
  const now = Date.now();
  for (const entry of targetHealth.values()) {
    if (entry.cooldown_until && entry.cooldown_until <= now) {
      entry.cooldown_until = 0;
      if (entry.status === 'cooldown') entry.status = 'degraded';
    }
  }
}

export function clearAllCooldowns() {
  for (const entry of targetHealth.values()) {
    entry.cooldown_until = 0;
    if (entry.status === 'cooldown' || entry.status === 'unavailable') {
      entry.status = 'unknown';
    }
  }
}

export function isTargetCoolingDown(provider, model) {
  const entry = targetHealth.get(getKey(provider, model));
  if (!entry || !entry.cooldown_until) return false;
  if (entry.cooldown_until <= Date.now()) {
    entry.cooldown_until = 0;
    if (entry.status === 'cooldown') entry.status = 'degraded';
    return false;
  }
  return true;
}

export function recordTargetSuccess(provider, model, { latencyMs = null, tokenUsage = null, toolCallingSupported = true } = {}) {
  const entry = getOrCreate(provider, model);
  entry.status = 'healthy';
  entry.last_success_at = new Date().toISOString();
  entry.last_latency_ms = Number.isFinite(latencyMs) ? Math.round(latencyMs) : entry.last_latency_ms;
  entry.last_tokens = tokenUsage || entry.last_tokens;
  entry.cooldown_until = 0;
  entry.consecutive_failures = 0;
  entry.total_requests += 1;
  entry.total_successes += 1;
  if (typeof toolCallingSupported === 'boolean') {
    entry.tool_calling_supported = toolCallingSupported;
  }
}

export function recordTargetFailure(provider, model, error, { latencyMs = null } = {}) {
  const code = error?.code || AI_ERROR_CODES.UPSTREAM_ERROR;
  if (code === AI_ERROR_CODES.CANCELLED || error?.isCancelled === true) {
    return;
  }
  const entry = getOrCreate(provider, model);
  const now = Date.now();
  entry.last_error_at = new Date(now).toISOString();
  entry.last_error = redactSecrets(error?.message || 'Provider error').slice(0, 300);
  entry.last_error_code = code;
  entry.last_latency_ms = Number.isFinite(latencyMs) ? Math.round(latencyMs) : entry.last_latency_ms;
  entry.consecutive_failures += 1;
  entry.total_requests += 1;
  entry.total_failures += 1;

  if (code === AI_ERROR_CODES.QUOTA_EXHAUSTED || code === AI_ERROR_CODES.RATE_LIMITED) {
    entry.quota_errors += 1;
  }

  const defaultCooldown = COOLDOWN_MS_BY_CODE[code] ?? 30_000;
  const backoffMultiplier = Math.min(4, 1 + Math.max(0, entry.consecutive_failures - 1) * 0.5);
  const cooldownMs = error?.retryAfterMs
    ? Math.max(error.retryAfterMs, 5_000)
    : Math.min(30 * 60_000, Math.round(defaultCooldown * backoffMultiplier));

  entry.cooldown_until = now + cooldownMs;
  entry.status = code === AI_ERROR_CODES.AUTH_ERROR || code === AI_ERROR_CODES.FREE_ONLY_BLOCKED
    ? 'unavailable'
    : 'cooldown';

  if (code === AI_ERROR_CODES.UNSUPPORTED_MODEL && /tool|function/i.test(entry.last_error || '')) {
    entry.tool_calling_supported = false;
  }
}

export function recordTargetCapability(provider, model, { reachable, toolCallingSupported = null, error = null } = {}) {
  const entry = getOrCreate(provider, model);
  if (typeof toolCallingSupported === 'boolean') {
    entry.tool_calling_supported = toolCallingSupported;
  }
  if (reachable === false) {
    entry.status = 'unavailable';
    if (error) {
      entry.last_error = redactSecrets(error).slice(0, 300);
      entry.last_error_at = new Date().toISOString();
    }
  } else if (reachable === true && entry.status === 'unknown') {
    entry.status = 'healthy';
  }
}

export function getTargetHealth(provider, model) {
  clearExpiredCooldowns();
  const entry = targetHealth.get(getKey(provider, model));
  if (!entry) {
    return {
      status: 'unknown',
      last_success_at: null,
      last_error_at: null,
      last_error: null,
      last_error_code: null,
      last_latency_ms: null,
      last_tokens: null,
      cooldown_remaining_ms: 0,
      consecutive_failures: 0,
      total_requests: 0,
      total_successes: 0,
      total_failures: 0,
      quota_errors: 0,
      tool_calling_supported: null,
    };
  }
  return {
    status: entry.status,
    last_success_at: entry.last_success_at,
    last_error_at: entry.last_error_at,
    last_error: entry.last_error,
    last_error_code: entry.last_error_code,
    last_latency_ms: entry.last_latency_ms,
    last_tokens: entry.last_tokens,
    cooldown_remaining_ms: entry.cooldown_until > Date.now() ? entry.cooldown_until - Date.now() : 0,
    consecutive_failures: entry.consecutive_failures,
    total_requests: entry.total_requests,
    total_successes: entry.total_successes,
    total_failures: entry.total_failures,
    quota_errors: entry.quota_errors,
    tool_calling_supported: entry.tool_calling_supported,
  };
}

export function getAllProviderHealth() {
  clearExpiredCooldowns();
  return [...targetHealth.values()].map((entry) => ({
    provider: entry.provider,
    model: entry.model,
    ...getTargetHealth(entry.provider, entry.model),
  }));
}
