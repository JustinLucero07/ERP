/**
 * API client. The access token lives only in memory; the refresh token is an httpOnly cookie that the browser
 * sends to /api/v1/auth/* (same origin thanks to the Next rewrite). A 401 triggers one shared refresh attempt.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: { issues?: Array<{ path: string; message: string }>; [k: string]: unknown },
  ) {
    super(message);
  }

  /** Field errors from a VALIDATION response, keyed by field path. */
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const i of this.details?.issues ?? []) out[i.path] = i.message;
    if (typeof this.details?.field === 'string') out[this.details.field] = this.message;
    return out;
  }
}

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onSessionLost: (() => void) | null = null;

export const setAccessToken = (t: string | null) => { accessToken = t; };
export const hasAccessToken = () => accessToken !== null;
export const setSessionLostHandler = (fn: () => void) => { onSessionLost = fn; };

export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', credentials: 'same-origin' })
    .then(async (r) => {
      if (!r.ok) return false;
      accessToken = (await r.json()).accessToken;
      return true;
    })
    .catch(() => false)
    .finally(() => { setTimeout(() => { refreshing = null; }, 0); });
  return refreshing;
}

type Query = Record<string, string | number | boolean | undefined | null>;

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; query?: Query } = {}): Promise<T> {
  const qs = opts.query
    ? '?' + new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString()
    : '';
  const send = () => fetch(`/api/v1${path}${qs}`, {
    method: opts.method ?? 'GET',
    credentials: 'same-origin',
    headers: { ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  let res: Response;
  try {
    res = await send();
    if (res.status === 401 && !path.startsWith('/auth/')) {
      if (await refreshSession()) res = await send();
      else onSessionLost?.();
    }
  } catch {
    throw new ApiError(0, 'NETWORK', 'No se pudo conectar con el servidor');
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? `HTTP_${res.status}`, e.message ?? res.statusText, e.details);
  }
  return data as T;
}

export const get = <T>(path: string, query?: Query) => api<T>(path, { query });
export const post = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });
export const patch = <T>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body });
export const put = <T>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });
export const del = <T>(path: string) => api<T>(path, { method: 'DELETE' });

/** Binary request (uploads/downloads) with the same auth + refresh behaviour. */
export async function apiBinary(path: string, opts: { method?: string; body?: BodyInit; contentType?: string; json?: unknown } = {}): Promise<Response> {
  const send = () => fetch(`/api/v1${path}`, {
    method: opts.method ?? 'GET',
    credentials: 'same-origin',
    headers: {
      ...(opts.json !== undefined ? { 'content-type': 'application/json' } : opts.contentType ? { 'content-type': opts.contentType } : {}),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body,
  });
  let res = await send();
  if (res.status === 401 && (await refreshSession())) res = await send();
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? `HTTP_${res.status}`, e.message ?? res.statusText, e.details);
  }
  return res;
}

/** Opens a PDF/file from the API in a new tab (or downloads it). */
export async function openFile(path: string, opts: { method?: string; json?: unknown; download?: string } = {}) {
  const res = await apiBinary(path, { method: opts.method, json: opts.json });
  const url = URL.createObjectURL(await res.blob());
  if (opts.download) {
    const a = document.createElement('a');
    a.href = url;
    a.download = opts.download;
    a.click();
  } else {
    window.open(url, '_blank', 'noopener');
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * POST that answers with server-sent events (the AI assistant). Calls onEvent for each `data:` message until the stream
 * ends or `signal` aborts. Same auth and single refresh attempt as the other requests.
 */
export async function streamEvents<E>(path: string, body: unknown, onEvent: (e: E) => void, signal?: AbortSignal): Promise<void> {
  const send = () => fetch(`/api/v1${path}`, {
    method: 'POST', credentials: 'same-origin', signal,
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify(body),
  });
  let res: Response;
  try {
    res = await send();
    if (res.status === 401 && (await refreshSession())) res = await send();
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    throw new ApiError(0, 'NETWORK', 'No se pudo conectar con el servidor');
  }
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? `HTTP_${res.status}`, e.message ?? res.statusText, e.details);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
        if (data) onEvent(JSON.parse(data) as E);
      }
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') throw e;
  }
}
