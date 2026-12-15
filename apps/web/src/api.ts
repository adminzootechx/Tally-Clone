import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(readonly code: string, message: string, readonly status: number, readonly field?: string) { super(message); }
}

// ponytail: token in sessionStorage (gone when the tab closes); move to an httpOnly cookie before go-live.
let token: string | null = null;
try { token = sessionStorage.getItem('bahi.token'); } catch { /* storage blocked: sign in each time */ }
export const signedIn = () => !!token;
export function setToken(t: string | null) {
  token = t;
  try { if (t) sessionStorage.setItem('bahi.token', t); else sessionStorage.removeItem('bahi.token'); } catch { /* as above */ }
}

export async function call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  return (await send(method, path, body, headers))?.data as T;
}
/** Sends a file as itself (not JSON); the server checks its type from the bytes. */
export const upload = <T = any>(path: string, file: File) => sendFile<T>(path, file);
export async function sendFile<T = any>(path: string, file: File, headers: Record<string, string> = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch('/api/v1' + path, { method: 'POST', body: file, headers: { ...headers, 'Content-Type': file.type || 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch { throw new ApiError('OFFLINE', "Can't reach FileIt. Check your connection and try again.", 0); }
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(j?.error?.code ?? 'ERROR', r.status === 413 ? 'Files can be up to 4 MB.' : j?.error?.message ?? 'Something went wrong. Please try again.', r.status, j?.error?.field);
  return j.data as T;
}
/** Downloads a protected file and opens it. */
export async function download(path: string, name: string) {
  const r = await fetch('/api/v1' + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok) throw new ApiError('ERROR', 'This file is no longer available.', r.status);
  const url = URL.createObjectURL(await r.blob()), a = document.createElement('a');
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The whole reply, for lists that come a page at a time. */
async function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  let r: Response;
  try {
    r = await fetch('/api/v1' + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    });
  } catch {
    throw new ApiError('OFFLINE', "Can't reach FileIt. Check your connection and try again.", 0);
  }
  if (r.status === 204) return undefined;
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && token && path !== '/auth/login') { setToken(null); location.reload(); }
    throw new ApiError(j?.error?.code ?? 'ERROR', j?.error?.message ?? 'Something went wrong. Please try again.', r.status, j?.error?.field);
  }
  return j;
}

/** A list that grows with "Show older": loads the first page when `path` changes. */
export function usePages<T = any>(path: string) {
  const [s, set] = useState<{ rows?: T[]; next?: string | null; error?: string; path?: string }>({});
  const [n, again] = useState(0), [busy, setBusy] = useState(false);
  const current = useRef(path);
  current.current = path;
  useEffect(() => {
    let live = true;
    send('GET', path).then((j) => live && set({ rows: j.data, next: j.meta?.nextCursor, path }), (e) => live && set({ error: e.message, path }));
    return () => { live = false; };
  }, [path, n]);
  const fresh = s.path === path;
  const more = async () => {
    if (!s.next || busy) return;
    setBusy(true);
    try {
      const j = await send('GET', `${path}${path.includes('?') ? '&' : '?'}cursor=${s.next}`);
      // A reply for a filter the user has since left is dropped.
      if (current.current === path) set((x) => ({ rows: [...x.rows!, ...j.data], next: j.meta?.nextCursor, path }));
    } catch (e) { if (current.current === path) set((x) => ({ ...x, error: (e as Error).message })); }
    setBusy(false);
  };
  return { data: fresh ? s.rows : undefined, error: fresh ? s.error : undefined, hasMore: fresh && !!s.next, busy, more, reload: useCallback(() => again((x) => x + 1), []) };
}
export const get = <T = any>(p: string) => call<T>('GET', p);
/** Creates carry an idempotency key made once per form, so a double press or a retry never saves twice. */
export const post = <T = any>(p: string, b: unknown, key?: string) => call<T>('POST', p, b, key ? { 'Idempotency-Key': key } : {});

/** Loads when `path` changes; null path waits. */
export function useGet<T = any>(path: string | null) {
  const [s, set] = useState<{ data?: T; error?: string; path?: string | null }>({});
  const [n, again] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    get<T>(path).then((data) => live && set({ data, path }), (e) => live && set({ error: e.message, path }));
    return () => { live = false; };
  }, [path, n]);
  const fresh = s.path === path;
  return { data: fresh ? s.data : undefined, error: fresh ? s.error : undefined, reload: useCallback(() => again((x) => x + 1), []) };
}

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const nice = (d: string) => `${Number(d.slice(8, 10))} ${M[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
export const monthName = (m: string) => M[Number(m.slice(5, 7)) - 1];

export interface Company { id: string; name: string; role: string; permissions: string[] }
export interface Me { id: string; name: string; email: string; companies: Company[] }
export interface Ledger {
  id: string; name: string; groupId: string; gstin: string | null; partyStateCode: string | null; billwise: boolean; active: boolean;
  address: string | null; creditLimit: string | null; balance: { dr: string; cr: string }; role: string | null; isSystem: boolean; openingAmount: string; defaultCreditDays: number | null; costCentres?: boolean; currency?: string | null;
}
export interface Group { id: string; name: string; parentId: string | null; nature: string; behavesAs: string | null; affectsGrossProfit: boolean }
export interface Item { id: string; name: string; code: string | null; kind: string; unit: string; hsn: string | null; gstRate: string; cessRate: string; valuation: string; openingQty: string; openingValue: string; active: boolean }
export interface Reg { id: string; gstin: string; stateCode: string; stateName: string; label: string | null; address: string | null; lutRef: string | null }
/** Cost categories are the axes; centres sit in one category and may nest. */
export interface CostCentres { categories: { id: string; name: string }[]; centres: { id: string; categoryId: string; parentId: string | null; name: string; active: boolean }[] }
export interface VType { id: string; baseType: string; name: string; numbering: string }
