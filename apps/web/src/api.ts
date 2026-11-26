import { useCallback, useEffect, useState } from 'react';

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
  let r: Response;
  try {
    r = await fetch('/api/v1' + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    });
  } catch {
    throw new ApiError('OFFLINE', "Can't reach Bahi. Check your connection and try again.", 0);
  }
  if (r.status === 204) return undefined as T;
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && token && path !== '/auth/login') { setToken(null); location.reload(); }
    throw new ApiError(j?.error?.code ?? 'ERROR', j?.error?.message ?? 'Something went wrong. Please try again.', r.status, j?.error?.field);
  }
  return j?.data as T;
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
  address: string | null; creditLimit: string | null; balance: { dr: string; cr: string }; role: string | null; isSystem: boolean; openingAmount: string; defaultCreditDays: number | null;
}
export interface Group { id: string; name: string; parentId: string | null; nature: string; behavesAs: string | null; affectsGrossProfit: boolean }
export interface Item { id: string; name: string; code: string | null; kind: string; unit: string; hsn: string | null; gstRate: string; cessRate: string; valuation: string; openingQty: string; openingValue: string; active: boolean }
export interface Reg { id: string; gstin: string; stateCode: string; stateName: string; label: string | null; address: string | null }
export interface VType { id: string; baseType: string; name: string; numbering: string }
