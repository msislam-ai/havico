import { auth } from './firebase';

const BASE = import.meta.env.VITE_API_URL || '/api';

export class ApiError extends Error {
  constructor(message, { status, code, fields, conflicts, requiresConfirmation } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.conflicts = conflicts;
    this.requiresConfirmation = requiresConfirmation;
  }
}

async function request(method, path, body) {
  // The ID token is attached here; the server derives the user identity from it, never from the body.
  const token = auth?.currentUser ? await auth.currentUser.getIdToken() : null;
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.', { code: 'NETWORK' });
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
    });
  }
  return data;
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body) => request('POST', path, body ?? {}),
  put: (path, body) => request('PUT', path, body ?? {}),
  patch: (path, body) => request('PATCH', path, body ?? {}),
  delete: (path, body) => request('DELETE', path, body),
  download: async (path) => {
    const token = auth?.currentUser ? await auth.currentUser.getIdToken() : null;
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
