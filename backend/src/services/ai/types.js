// Shared types, error taxonomy, secret redaction, retry helpers, and FREE_ONLY policy checks.

export const AI_ERROR_CODES = Object.freeze({
  NOT_CONFIGURED: 'AI_NOT_CONFIGURED',
  AUTH_ERROR: 'AI_AUTH_ERROR',
  INVALID_REQUEST: 'AI_INVALID_REQUEST',
  UNSUPPORTED_MODEL: 'AI_UNSUPPORTED_MODEL',
  QUOTA_EXHAUSTED: 'AI_QUOTA_EXHAUSTED',
  RATE_LIMITED: 'AI_RATE_LIMITED',
  TIMEOUT: 'AI_TIMEOUT',
  NETWORK_ERROR: 'AI_NETWORK_ERROR',
  TOOL_ERROR: 'AI_TOOL_ERROR',
  INVALID_TOOL_ARGS: 'AI_INVALID_TOOL_ARGS',
  PROVIDER_OUTAGE: 'AI_PROVIDER_OUTAGE',
  FREE_ONLY_BLOCKED: 'AI_FREE_ONLY_BLOCKED',
  ALL_UNAVAILABLE: 'AI_ALL_PROVIDERS_UNAVAILABLE',
  UPSTREAM_ERROR: 'AI_UPSTREAM_ERROR',
  CANCELLED: 'AI_CANCELLED',
});

// Paid-only Gemini models that MUST NEVER run when FREE_ONLY mode is active.
export const PAID_ONLY_GEMINI_MODELS = new Set([
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-3-pro-image',
  'gemini-nano-banana-3',
  'gemini-3.1-flash-lite-image',
  'gemini-omni-1.2-flash',
  'genie-4',
  'lyria-4',
  'lyria-3.5',
  'lyria-3-clip-preview',
  'deep-research-preview-04-2026',
  'deep-research-max-preview-04-2026',
]);

// Known free-tier compatible Gemini text + tool-calling models.
export const FREE_GEMINI_MODELS = [
  'gemini-helium',
  'gemini-3.5-flash-lite',
];

// Known free-tier eligible Groq models with tool-calling support.
export const FREE_GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3-32b',
  'meta-llama/llama-4-scout-17b-16e-instruct',
];

// Deprecated or unsupported Gemini models that should always be rejected.
export const DEPRECATED_GEMINI_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'lyria-realtime-exp',
]);

export function parseBoolEnv(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const norm = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(norm)) return true;
  if (['0', 'false', 'no', 'off'].includes(norm)) return false;
  return fallback;
}

export function parseIntEnv(value, fallback, min, max) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const num = Math.trunc(Number(value));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function parseCsvModels(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function dedupeStrings(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const val = String(item || '').trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export function isFreeOnlyEnabled() {
  return parseBoolEnv(process.env.AI_FREE_ONLY, true);
}

export function getAiRuntimeConfig() {
  return {
    provider: String(process.env.AI_PROVIDER || 'auto').trim().toLowerCase() || 'auto',
    fallbackEnabled: parseBoolEnv(process.env.AI_FALLBACK_ENABLED, true),
    freeOnly: isFreeOnlyEnabled(),
    maxRetries: parseIntEnv(process.env.AI_MAX_RETRIES, 2, 0, 5),
    timeoutMs: parseIntEnv(process.env.AI_REQUEST_TIMEOUT_MS, 60000, 5000, 180000),
    maxOutputTokens: parseIntEnv(process.env.AI_MAX_OUTPUT_TOKENS, 4096, 256, 8192),
  };
}

/**
 * Strips API keys, bearer tokens, and raw credential patterns from any error/log string.
 */
export function redactSecrets(input) {
  return String(input || '')
    .replace(/\bAIza[0-9A-Za-z\-_]{16,}\b/g, '[REDACTED_KEY]')
    .replace(/\bsk-or-v1-[0-9A-Za-z\-_]{16,}\b/g, '[REDACTED_KEY]')
    .replace(/\bsk-[0-9A-Za-z\-_]{16,}\b/g, '[REDACTED_KEY]')
    .replace(/\bgsk_[0-9A-Za-z\-_]{16,}\b/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z\-_.~+/=]{12,}/gi, 'Bearer [REDACTED]')
    .replace(/([?&](?:key|api_key|token)=)[^&\s]+/gi, '$1[REDACTED]');
}

export class AiServiceError extends Error {
  constructor(
    message,
    {
      status = 502,
      code = AI_ERROR_CODES.UPSTREAM_ERROR,
      retryable = false,
      fallbackEligible = true,
      provider = null,
      model = null,
      retryAfterMs = null,
      httpStatus = null,
    } = {}
  ) {
    super(redactSecrets(message));
    this.name = 'AiServiceError';
    this.status = status;
    this.code = code;
    this.retryable = Boolean(retryable);
    this.fallbackEligible = Boolean(fallbackEligible);
    this.provider = provider;
    this.model = model;
    this.retryAfterMs = Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? retryAfterMs : null;
    this.httpStatus = httpStatus;
  }
}

export function isModelAllowedInFreeMode(provider, model) {
  const m = String(model || '').trim().toLowerCase();
  if (!m) return { allowed: false, reason: 'Model ID is empty.' };

  if (provider === 'gemini') {
    if (DEPRECATED_GEMINI_MODELS.has(m)) {
      return { allowed: false, reason: `Gemini model "${model}" is deprecated or retired.` };
    }
    if (PAID_ONLY_GEMINI_MODELS.has(m)) {
      return { allowed: false, reason: `Gemini model "${model}" requires a paid tier and is blocked in FREE_ONLY mode.` };
    }
    if (FREE_GEMINI_MODELS.includes(m)) {
      return { allowed: true, reason: null };
    }
    return {
      allowed: false,
      reason: `Gemini model "${model}" is not on the verified free-tier allowlist (${FREE_GEMINI_MODELS.join(', ')}). Blocked in FREE_ONLY mode.`,
    };
  }

  if (provider === 'openrouter') {
    if (m === 'openrouter/free' || m.endsWith(':free')) {
      return { allowed: true, reason: null };
    }
    return {
      allowed: false,
      reason: `OpenRouter model "${model}" is not marked free (must be "openrouter/free" or end with ":free"). Blocked in FREE_ONLY mode.`,
    };
  }

  if (provider === 'groq') {
    if (FREE_GROQ_MODELS.includes(m)) {
      return { allowed: true, reason: null };
    }
    return {
      allowed: false,
      reason: `Groq model "${model}" is not on the free-tier allowlist (${FREE_GROQ_MODELS.join(', ')}). Blocked in FREE_ONLY mode.`,
    };
  }

  if (provider === 'ollama') {
    // Local self-hosted inference does not incur API token charges.
    return { allowed: true, reason: null };
  }

  return { allowed: false, reason: `Unknown provider "${provider}".` };
}

export function parseRetryAfterMs(headers) {
  if (!headers) return null;
  let value = null;
  if (typeof headers.get === 'function') {
    value = headers.get('retry-after');
  } else if (typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === 'retry-after') {
        value = Array.isArray(v) ? v[0] : v;
        break;
      }
    }
  }
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 120_000);
  }
  const dateMs = Date.parse(String(value));
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    return delta > 0 ? Math.min(delta, 120_000) : null;
  }
  return null;
}

export function computeBackoffMs(attempt, retryAfterMs = null) {
  if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(retryAfterMs, 15_000);
  }
  const base = Math.min(4000, 350 * (2 ** Math.max(0, attempt - 1)));
  const jitter = Math.floor(Math.random() * 250);
  return base + jitter;
}

export function extractErrorMessageFromBody(body) {
  if (!body) return '';
  if (typeof body === 'object') {
    const msg = body?.error?.message || body?.message || (typeof body?.error === 'string' ? body.error : '');
    if (msg) return redactSecrets(String(msg)).slice(0, 360);
    return '';
  }
  const text = String(body).trim();
  if (!text) return '';
  try {
    const parsed = JSON.parse(text);
    const msg = parsed?.error?.message || parsed?.message || (typeof parsed?.error === 'string' ? parsed.error : '');
    if (msg) return redactSecrets(String(msg)).slice(0, 360);
  } catch {
    // Plain text response
  }
  return redactSecrets(text).slice(0, 360);
}

export function isAbortError(err) {
  if (!err) return false;
  if (err.code === AI_ERROR_CODES.CANCELLED || err.isCancelled === true) return true;
  if (err.name === 'AbortError' || err.name === 'APIUserAbortError') return true;
  return false;
}

export function createCancelledError({ provider = null, model = null, message = 'AI request was cancelled.' } = {}) {
  const err = new AiServiceError(message, {
    status: 499,
    code: AI_ERROR_CODES.CANCELLED,
    retryable: false,
    fallbackEligible: false,
    provider,
    model,
  });
  err.isCancelled = true;
  return err;
}

export function assertNotAborted(signal, { provider = null, model = null } = {}) {
  if (signal?.aborted) {
    throw createCancelledError({ provider, model });
  }
}

export function classifyUpstreamError({
  provider,
  model,
  err = null,
  httpStatus = 0,
  detail = '',
  retryAfterMs = null,
  signal = null,
}) {
  if (err instanceof AiServiceError) return err;
  if (signal?.aborted || err?.isCancelled === true || err?.code === AI_ERROR_CODES.CANCELLED) {
    return createCancelledError({ provider, model });
  }
  const label = provider || 'AI provider';
  const cleanDetail = redactSecrets(detail || '')
    .replace(/API error occurred:\s*\{\s*"httpMeta"\s*:\s*\{[\s\S]*\}\s*\}\s*$/i, '')
    .trim()
    .slice(0, 360);
  const lower = `${err?.message || ''} ${cleanDetail}`.toLowerCase();
  const statusNum = Number(httpStatus || err?.status || err?.statusCode || err?.httpMeta?.response?.status || 0);

  if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || lower.includes('aborted') || lower.includes('timed out') || lower.includes('timeout')) {
    return new AiServiceError(`${label} request timed out (${model || 'default'}).`, {
      status: 504,
      code: AI_ERROR_CODES.TIMEOUT,
      retryable: true,
      fallbackEligible: true,
      provider,
      model,
      httpStatus: statusNum || null,
    });
  }

  if (
    statusNum === 401 ||
    statusNum === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('incorrect api key') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthenticated') ||
    lower.includes('unauthorized')
  ) {
    return new AiServiceError(`${label} rejected the configured server API key or permissions.`, {
      status: 503,
      code: AI_ERROR_CODES.AUTH_ERROR,
      retryable: false,
      fallbackEligible: true,
      provider,
      model,
      httpStatus: statusNum || null,
    });
  }

  if (
    statusNum === 402 ||
    lower.includes('insufficient credits') ||
    lower.includes('insufficient quota') ||
    lower.includes('exceeded your current quota') ||
    lower.includes('quota exceeded') ||
    lower.includes('billing') ||
    lower.includes('daily limit') ||
    lower.includes('free-models-per-day')
  ) {
    return new AiServiceError(`${label} free quota is exhausted for ${model || 'this model'}.`, {
      status: 429,
      code: AI_ERROR_CODES.QUOTA_EXHAUSTED,
      retryable: false,
      fallbackEligible: true,
      provider,
      model,
      retryAfterMs,
      httpStatus: statusNum || 429,
    });
  }

  if (statusNum === 429 || lower.includes('rate limit') || lower.includes('resource_exhausted') || lower.includes('too many requests')) {
    return new AiServiceError(`${label} hit a rate limit for ${model || 'this model'}.`, {
      status: 429,
      code: AI_ERROR_CODES.RATE_LIMITED,
      retryable: true,
      fallbackEligible: true,
      provider,
      model,
      retryAfterMs,
      httpStatus: statusNum || 429,
    });
  }

  if (
    statusNum === 404 ||
    lower.includes('not_found') ||
    lower.includes('model not found') ||
    lower.includes('does not exist') ||
    lower.includes('does not support tool') ||
    lower.includes('does not support function') ||
    lower.includes('tool use is not supported') ||
    lower.includes('no endpoints found that support tool')
  ) {
    return new AiServiceError(`${label} model "${model}" is unavailable or does not support tool calling.${cleanDetail ? ` ${cleanDetail}` : ''}`, {
      status: 502,
      code: AI_ERROR_CODES.UNSUPPORTED_MODEL,
      retryable: false,
      fallbackEligible: true,
      provider,
      model,
      httpStatus: statusNum || null,
    });
  }

  if (statusNum === 400 || lower.includes('invalid_argument') || lower.includes('bad request')) {
    return new AiServiceError(`${label} rejected the request format: ${cleanDetail || 'Invalid request.'}`, {
      status: 502,
      code: AI_ERROR_CODES.INVALID_REQUEST,
      retryable: false,
      fallbackEligible: true,
      provider,
      model,
      httpStatus: statusNum || 400,
    });
  }

  if (statusNum >= 500) {
    return new AiServiceError(`${label} is temporarily unavailable (HTTP ${statusNum}).`, {
      status: 503,
      code: AI_ERROR_CODES.PROVIDER_OUTAGE,
      retryable: true,
      fallbackEligible: true,
      provider,
      model,
      retryAfterMs,
      httpStatus: statusNum,
    });
  }

  if (
    statusNum === 0 &&
    (lower.includes('fetch failed') || lower.includes('econnrefused') || lower.includes('enotfound') || lower.includes('econnreset') || lower.includes('network'))
  ) {
    return new AiServiceError(`Could not reach ${label}.${cleanDetail ? ` ${cleanDetail}` : ''}`, {
      status: 503,
      code: AI_ERROR_CODES.NETWORK_ERROR,
      retryable: true,
      fallbackEligible: true,
      provider,
      model,
      httpStatus: null,
    });
  }

  return new AiServiceError(`${label} request failed${cleanDetail ? `: ${cleanDetail}` : '.'}`, {
    status: 502,
    code: AI_ERROR_CODES.UPSTREAM_ERROR,
    retryable: statusNum >= 500,
    fallbackEligible: true,
    provider,
    model,
    httpStatus: statusNum || null,
  });
}

export function withTimeout(promiseFactory, timeoutMs, label = 'AI provider', externalSignal = null) {
  if (externalSignal?.aborted) {
    return Promise.reject(createCancelledError({ message: `${label} request was cancelled.` }));
  }

  const controller = new AbortController();
  let timer;
  let onExternalAbort = null;

  const cancelPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} request timed out after ${timeoutMs}ms`);
      err.name = 'TimeoutError';
      controller.abort(err);
      reject(err);
    }, timeoutMs);

    if (externalSignal) {
      onExternalAbort = () => {
        const err = createCancelledError({ message: `${label} request was cancelled.` });
        controller.abort(err);
        reject(err);
      };
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  });

  return Promise.race([
    Promise.resolve().then(() => promiseFactory(controller.signal)),
    cancelPromise,
  ]).finally(() => {
    clearTimeout(timer);
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  });
}

export function abortableDelay(ms, signal = null) {
  if (signal?.aborted) {
    return Promise.reject(createCancelledError());
  }
  if (!Number.isFinite(ms) || ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createCancelledError());
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export function safeJsonParseArgs(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { ok: true, value: raw };
  if (typeof raw !== 'string' || !raw.trim()) return { ok: true, value: {} };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, value: parsed };
    }
    return { ok: false, error: 'Tool arguments must be a JSON object.' };
  } catch {
    return { ok: false, error: 'Tool arguments contained invalid JSON.' };
  }
}

export function emptyObjectSchemaIfNeeded(parameters) {
  if (!parameters || typeof parameters !== 'object') {
    return { type: 'object', properties: {} };
  }
  const props = parameters.properties && typeof parameters.properties === 'object' ? parameters.properties : {};
  return {
    type: 'object',
    properties: props,
    ...(Array.isArray(parameters.required) && parameters.required.length > 0 ? { required: parameters.required } : {}),
  };
}

export function normalizeCanonicalHistory(historyMessages, userMessage) {
  const out = [];
  for (const msg of historyMessages || []) {
    if (!msg?.content) continue;
    const role = msg.role === 'assistant' ? 'assistant' : msg.role === 'user' ? 'user' : null;
    if (!role) continue;
    const text = String(msg.content);
    const prev = out[out.length - 1];
    if (prev && prev.role === role) {
      prev.content = `${prev.content}\n\n${text}`;
    } else {
      out.push({ role, content: text });
    }
  }
  while (out.length > 0 && out[0].role !== 'user') {
    out.shift();
  }
  const current = String(userMessage || '');
  const last = out[out.length - 1];
  if (last && last.role === 'user') {
    last.content = `${last.content}\n\n${current}`;
  } else {
    out.push({ role: 'user', content: current });
  }
  return out;
}
