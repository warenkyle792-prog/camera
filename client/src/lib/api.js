/**
 * Minimal typed API client for the RADA backend.
 * The browser only ever talks to relative /api paths — Supabase credentials
 * never reach the client.
 */

const TOKEN_KEY = 'rada.token';

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable — session simply will not persist */
  }
}

export function onUnauthorized(handler) {
  window.addEventListener('rada:unauthorized', handler);
  return () => window.removeEventListener('rada:unauthorized', handler);
}

async function parseBody(res) {
  const type = res.headers.get('content-type') || '';
  if (type.includes('application/json')) return res.json();
  return res.text();
}

async function request(path, { method = 'GET', body, signal, raw = false } = {}) {
  const token = getToken();
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      signal,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new ApiError(err.message === 'Failed to fetch' ? 'Cannot reach the RADA API server.' : err.message, 0, 'network_error');
  }

  const data = await parseBody(res);
  if (!res.ok) {
    const message = data?.error?.message || `Request failed (${res.status})`;
    if (res.status === 401 && token) {
      setToken(null);
      window.dispatchEvent(new Event('rada:unauthorized'));
    }
    throw new ApiError(message, res.status, data?.error?.code);
  }
  if (raw) return { data, headers: res.headers };
  return data;
}

export const api = {
  get: (path, opts) => request(path, { ...opts, method: 'GET' }),
  post: (path, body, opts) => request(path, { ...opts, method: 'POST', body }),
  patch: (path, body, opts) => request(path, { ...opts, method: 'PATCH', body }),
  del: (path, opts) => request(path, { ...opts, method: 'DELETE' }),
  raw: (path, opts) => request(path, { ...opts, method: 'GET', raw: true }),
};

/** Convert a Drive-style file download into a browser download. */
export function triggerCsvDownload(csv, filename) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
