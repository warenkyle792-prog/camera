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
  put: (path, body, opts) => request(path, { ...opts, method: 'PUT', body }),
  del: (path, opts) => request(path, { ...opts, method: 'DELETE' }),
  raw: (path, opts) => request(path, { ...opts, method: 'GET', raw: true }),
};

/**
 * POST JSON with real upload progress. `fetch` cannot report request-body
 * progress, and photo uploads need a genuine indicator rather than a spinner.
 * @param {(fraction: number) => void} [onProgress] 0..1
 */
export function uploadJson(path, body, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${path}`);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', 'application/json');
    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.min(1, e.loaded / e.total));
      };
    }
    xhr.onload = () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* non-JSON body — fall through to the status-based message */
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1);
        resolve(data);
        return;
      }
      const message = data?.error?.message || `Upload failed (${xhr.status}).`;
      if (xhr.status === 401 && token) {
        setToken(null);
        window.dispatchEvent(new Event('rada:unauthorized'));
      }
      reject(new ApiError(message, xhr.status, data?.error?.code));
    };
    xhr.onerror = () =>
      reject(new ApiError('Cannot reach the RADA API server.', 0, 'network_error'));
    xhr.ontimeout = () => reject(new ApiError('The upload timed out.', 0, 'timeout'));
    xhr.send(JSON.stringify(body));
  });
}

/**
 * Fetch an authenticated export endpoint (CSV or Excel) and save the response
 * as a file. `fetch` must be used rather than a plain link so the bearer token
 * is attached — export links are not public.
 */
export async function downloadFile(path, filename) {
  const token = getToken();
  let res;
  try {
    res = await fetch(`/api${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch {
    throw new ApiError('Cannot reach the RADA API server.', 0, 'network_error');
  }
  if (!res.ok) {
    let message = `Export failed (${res.status}).`;
    try {
      const data = await res.json();
      message = data?.error?.message || message;
    } catch {
      /* non-JSON error body — keep the status message */
    }
    throw new ApiError(message, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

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
