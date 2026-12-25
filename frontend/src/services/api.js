import { auth, firebaseConfigured } from './firebase';

const BASE = import.meta.env.VITE_API_URL || '/api';

export class ApiError extends Error {
  constructor(message, { status, code, fields, conflicts, requiresConfirmation, details, aborted } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.conflicts = conflicts;
    this.requiresConfirmation = requiresConfirmation;
    this.details = details;
    this.aborted = Boolean(aborted);
  }
}

async function authToken() {
  if (auth?.currentUser) return auth.currentUser.getIdToken();
  return firebaseConfigured ? null : 'local-demo-token';
}

const DATA_CHANGED_EVENT = 'havico:data-changed';
const TAB_ID = typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : `tab-${Math.random().toString(36).slice(2)}-${Date.now()}`;

let activeDataUserId = null;
let mutationEpoch = 0;
const inFlightGets = new Map();
const dataChannel = typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel(DATA_CHANGED_EVENT)
  : null;

export function setDataChangeUser(userId) {
  const next = userId == null ? null : String(userId);
  if (next !== activeDataUserId) {
    activeDataUserId = next;
    mutationEpoch += 1;
    inFlightGets.clear();
  }
}

function dispatchLocalDataChange(detail) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail }));
}

if (dataChannel) {
  dataChannel.addEventListener('message', (event) => {
    const detail = event?.data;
    if (!detail || detail.tabId === TAB_ID) return;
    if (!detail.userId || !activeDataUserId || String(detail.userId) !== activeDataUserId) return;
    dispatchLocalDataChange(detail);
  });
}

function emitDataChange(method, path) {
  if (typeof window === 'undefined' || method === 'GET') return;
  const detail = {
    method,
    path,
    userId: activeDataUserId,
    tabId: TAB_ID,
    at: Date.now(),
  };
  dispatchLocalDataChange(detail);
  if (dataChannel && activeDataUserId) {
    try {
      dataChannel.postMessage(detail);
    } catch {
      /* ignore BroadcastChannel errors in restricted contexts */
    }
  }
}

export function notifyDataChanged(paths = []) {
  if (!Array.isArray(paths) || paths.length === 0) return;
  mutationEpoch += 1;
  inFlightGets.clear();
  for (const path of paths) {
    if (typeof path === 'string' && path.startsWith('/')) {
      emitDataChange('POST', path);
    }
  }
}

export function subscribeDataChange(prefixes, listener, options = {}) {
  if (typeof window === 'undefined') return () => {};
  const list = Array.isArray(prefixes) ? prefixes : [prefixes];
  const debounceMs = options.debounceMs ?? 60;
  let timer = null;
  let lastDetail = null;

  const flush = () => {
    timer = null;
    const detail = lastDetail;
    lastDetail = null;
    if (detail) listener(detail);
  };

  const handler = (event) => {
    const detail = event?.detail;
    if (!detail) return;
    if (detail.userId && activeDataUserId && String(detail.userId) !== activeDataUserId) return;
    const path = detail.path || '';
    if (!list.some((prefix) => path.startsWith(prefix))) return;
    lastDetail = detail;
    if (debounceMs <= 0) {
      flush();
      return;
    }
    if (timer === null) {
      timer = window.setTimeout(flush, debounceMs);
    }
  };

  window.addEventListener(DATA_CHANGED_EVENT, handler);
  return () => {
    window.removeEventListener(DATA_CHANGED_EVENT, handler);
    if (timer !== null) window.clearTimeout(timer);
  };
}

export function subscribeVisibilityRefresh(listener, minIntervalMs = 15_000) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  let lastRun = Date.now();
  const trigger = () => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastRun < minIntervalMs) return;
    lastRun = now;
    listener();
  };
  document.addEventListener('visibilitychange', trigger);
  window.addEventListener('focus', trigger);
  return () => {
    document.removeEventListener('visibilitychange', trigger);
    window.removeEventListener('focus', trigger);
  };
}

async function executeRequest(method, path, body, options = {}) {
  // The ID token is attached here; the server derives the user identity from it, never from the body.
  const token = await authToken();
  if (options?.signal?.aborted) {
    throw new ApiError('Request cancelled.', { code: 'ABORTED', aborted: true });
  }
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: options?.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError' || options?.signal?.aborted) {
      throw new ApiError('Request cancelled.', { code: 'ABORTED', aborted: true });
    }
    throw new ApiError('Cannot reach the server. Check your connection and try again.', { code: 'NETWORK' });
  }
  if (options?.signal?.aborted) {
    throw new ApiError('Request cancelled.', { code: 'ABORTED', aborted: true });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error;
    throw new ApiError(e?.message || 'Something went wrong. Please try again.', {
      status: res.status,
      code: e?.code,
      fields: e?.fields,
      conflicts: e?.conflicts,
      requiresConfirmation: e?.requires_confirmation === true,
      details: data,
      aborted: e?.code === 'AI_CANCELLED' || data?.cancelled === true,
    });
  }
  if (method !== 'GET') {
    mutationEpoch += 1;
    inFlightGets.clear();
    emitDataChange(method, path);
  }
  return data;
}

function request(method, path, body, options = {}) {
  if (method !== 'GET' || options?.signal) return executeRequest(method, path, body, options);
  const key = `${activeDataUserId || 'anon'}:${mutationEpoch}:${path}`;
  const existing = inFlightGets.get(key);
  if (existing) return existing;
  const pending = executeRequest('GET', path, undefined, options).finally(() => {
    if (inFlightGets.get(key) === pending) inFlightGets.delete(key);
  });
  inFlightGets.set(key, pending);
  return pending;
}

export const api = {
  get: (path, options) => request('GET', path, undefined, options),
  post: (path, body, options) => request('POST', path, body ?? {}, options),
  put: (path, body, options) => request('PUT', path, body ?? {}, options),
  patch: (path, body, options) => request('PATCH', path, body ?? {}, options),
  delete: (path, body, options) => request('DELETE', path, body, options),
  download: async (path) => {
    const token = await authToken();
    let response;
    try {
      response = await fetch(`${BASE}${path}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
    } catch {
      throw new ApiError('Cannot reach the server. Check your connection and try again.', { code: 'NETWORK' });
    }
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      const error = data?.error;
      throw new ApiError(error?.message || 'Something went wrong. Please try again.', {
        status: response.status,
        code: error?.code,
        fields: error?.fields,
        conflicts: error?.conflicts,
        requiresConfirmation: error?.requires_confirmation === true,
      });
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || 'havico-export';
    return { blob: await response.blob(), filename };
  },
};
