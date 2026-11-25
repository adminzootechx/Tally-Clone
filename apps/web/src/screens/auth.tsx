import { FormEvent, useEffect, useState } from 'react';
import { ApiError, post, setToken } from '../api';
import { Msg, Text } from '../ui';

export function Auth({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [f, set] = useState({ orgName: '', name: '', email: '', password: '' });
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const up = mode === 'up';
  useEffect(() => { document.title = 'Sign in · Bahi'; }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const { token } = await post('/auth/' + (up ? 'signup' : 'login'), up ? f : { email: f.email, password: f.password });
      setToken(token);
      onDone();
    } catch (x) { setErr(x as ApiError); setBusy(false); }
  };
  const t = (k: keyof typeof f) => ({ value: f[k], set: (v: string) => set({ ...f, [k]: v }), error: err?.field === k ? err.message : undefined, required: true });
  return (
    <div className="auth">
      <div className="auth-l">
        <b style={{ fontSize: 22, color: '#fff' }}>Bahi</b>
        <div style={{ display: 'grid', gap: 24 }}>
          <h1>Books that always balance.</h1>
          <div className="proof" aria-hidden="true">
            <div><span>Debit and credit</span><span>equal</span></div>
            <div><span>GST on invoices and in ledgers</span><span>equal</span></div>
            <div><span>Stock and Balance Sheet</span><span>equal</span></div>
            <div className="end"><span>Difference</span><span>₹0.00</span></div>
          </div>
        </div>
        <p style={{ color: '#aebbc9' }}>GST, stock and accounts for Indian businesses.</p>
      </div>
      <div className="auth-r">
        <form onSubmit={submit} noValidate>
          <h2 style={{ fontSize: 22 }}>{up ? 'Create your account' : 'Sign in'}</h2>
          {err && !err.field && <Msg kind="bad">{err.message}</Msg>}
          {up && <><Text label="Business or group name" autoComplete="organization" {...t('orgName')} /><Text label="Your name" autoComplete="name" {...t('name')} /></>}
          <Text label="Email" type="email" autoComplete="email" {...t('email')} />
          <Text label="Password" type="password" autoComplete={up ? 'new-password' : 'current-password'} hint={up ? 'At least 10 characters.' : undefined} {...t('password')} />
          <button className="btn pri" disabled={busy}>{busy ? 'Please wait…' : up ? 'Create account' : 'Sign in'}</button>
          <button type="button" className="btn plain" onClick={() => { setMode(up ? 'in' : 'up'); setErr(null); }}>{up ? 'I already have an account' : 'Create a new account'}</button>
        </form>
      </div>
    </div>
  );
}
