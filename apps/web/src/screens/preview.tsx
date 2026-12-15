import { Check, Menu, X } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { ApiError, post, setToken } from '../api';
import { Dialog, inr, Msg, Page, Text } from '../ui';

// The public entry point is an illustrative view of the workspace. It never
// calls a protected API or displays another organisation's accounting data.
export function Preview({ liveError, onRetry, onAuthenticated }: { liveError?: string; onRetry?: () => void; onAuthenticated?: () => void }) {
  const [menu, setMenu] = useState(false);
  const [auth, setAuth] = useState<'login' | 'signup' | null>(null);
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <header className={`shell ${menu ? 'open' : ''}`}>
        <div className="shell-in">
          <a className="brand" href="#/" onClick={() => setMenu(false)}>
            <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><rect x="1" y="1" width="24" height="24" rx="6" fill="none" stroke="#8FCBAE" strokeWidth="1.6" /><path d="M7 13.5l4 4 8-9" fill="none" stroke="#8FCBAE" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>FileIt
          </a>
          <button className="chip burger" aria-expanded={menu} aria-label={menu ? 'Close menu' : 'Open menu'} onClick={() => setMenu(!menu)}>{menu ? <X size={18} /> : <Menu size={18} />}</button>
          <nav className="nav" aria-label="Primary"><a href="#/" aria-current="page" onClick={() => setMenu(false)}>Home</a></nav>
          <div className="row tools"><span className="chip">Sample company</span><button className="chip" onClick={() => { setMenu(false); setAuth('login'); }}>Sign in</button></div>
        </div>
      </header>
      <main id="main" tabIndex={-1} style={{ outline: 'none' }}>
        <Page title="Your business at a glance" lead="Sample dashboard. These figures are illustrative and are not live company data."
          actions={<><button className="btn" onClick={() => setAuth('login')}>Sign in</button><button className="btn pri" onClick={() => setAuth('signup')}>Create account</button></>}>
          {liveError && <Msg kind="warn">Live company data is unavailable: {liveError} {onRetry && <button className="btn plain" onClick={onRetry}>Try again</button>}</Msg>}
          <section className="scheds" aria-label="Sample position">
            <article className="sched"><div className="sched-h"><h2>Cash and bank</h2></div>
              <div className="ln"><span>Current account</span><span>{inr('1548200.00')}</span></div>
              <div className="ln"><span>Cash</span><span>{inr('18500.00')}</span></div>
              <div className="tot"><span>Total</span><span>{inr('1566700.00')}</span></div>
            </article>
            <article className="sched"><div className="sched-h"><h2>Money to collect</h2><span>Receivables</span></div>
              <div className="ln"><span>Not due</span><span>{inr('384500.00')}</span></div>
              <div className="ln"><span>1 to 30 days late</span><span>{inr('72000.00')}</span></div>
              <div className="tot"><span>Total</span><span>{inr('456500.00')}</span></div>
            </article>
            <article className="sched"><div className="sched-h"><h2>Money to pay</h2><span>Payables</span></div>
              <div className="ln"><span>Not due</span><span>{inr('218400.00')}</span></div>
              <div className="ln"><span>1 to 30 days late</span><span>{inr('35600.00')}</span></div>
              <div className="tot"><span>Total</span><span>{inr('254000.00')}</span></div>
            </article>
            <article className="sched"><div className="sched-h"><h2>GST position</h2></div>
              <div className="ln"><span>Output tax</span><span>{inr('50400.00')}</span></div>
              <div className="ln"><span>Input credit</span><span>{inr('32100.00')}</span></div>
              <div className="tot"><span>Estimated tax to pay</span><span>{inr('18300.00')}</span></div>
            </article>
          </section>
          <div className="two">
            <article className="sched"><div className="sched-h"><h2>Income and expenses</h2></div>
              <div className="ln"><span>Income</span><span>{inr('1275000.00')}</span></div>
              <div className="ln"><span>Expenses</span><span>{inr('910000.00')}</span></div>
              <div className="tot"><span>Net profit</span><span>{inr('365000.00')}</span></div>
            </article>
            <article className="sched"><div className="sched-h"><h2>Books health</h2></div>
              {['Trial balance', 'Stock value', 'GST ledgers'].map((label) => <div className="ln" key={label}><span>{label}</span><span className="row"><Check className="tick" size={16} aria-hidden /> Agrees</span></div>)}
              <div className="tot"><span>Sample checks</span><span>3 of 3</span></div>
            </article>
          </div>
          <article className="sched"><div className="sched-h"><h2>Recent vouchers</h2><span>Sample entries</span></div>
            <div className="tw"><table><thead><tr><th>Date</th><th>Type</th><th>Number</th><th>Party</th><th className="num">Amount</th></tr></thead><tbody>
              <tr><td>10 Dec 2026</td><td>Sales</td><td>S-0142</td><td>Sample customer</td><td className="num">{inr('82600.00')}</td></tr>
              <tr><td>9 Dec 2026</td><td>Payment</td><td>P-0087</td><td>Sample supplier</td><td className="num">{inr('24500.00')}</td></tr>
            </tbody></table></div>
          </article>
        </Page>
      </main>
      {auth && <AuthDialog mode={auth} onMode={setAuth} onClose={() => setAuth(null)} onAuthenticated={onAuthenticated ?? (() => location.reload())} />}
    </>
  );
}

function AuthDialog({ mode, onMode, onClose, onAuthenticated }: {
  mode: 'login' | 'signup'; onMode: (mode: 'login' | 'signup') => void; onClose: () => void; onAuthenticated: () => void;
}) {
  const [form, setForm] = useState({ orgName: '', name: '', email: '', password: '' });
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const update = (field: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [field]: value }));
  const switchMode = (next: 'login' | 'signup') => { setError(null); onMode(next); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      const data = mode === 'signup' ? form : { email: form.email, password: form.password };
      const result = await post<{ token: string }>(`/auth/${mode}`, data);
      setToken(result.token);
      onAuthenticated();
      onClose();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  };
  return <Dialog title={mode === 'signup' ? 'Create account' : 'Sign in'} onClose={onClose}>
    <form className="auth-form" onSubmit={submit} noValidate>
      <p className="muted">{mode === 'signup' ? 'Create an organisation, then set up your first company.' : 'Sign in to see your companies and the full workspace.'}</p>
      {error && !error.field && <Msg kind="bad">{error.message}</Msg>}
      {mode === 'signup' && <>
        <Text label="Organisation name" value={form.orgName} set={update('orgName')} error={error?.field === 'orgName' ? error.message : undefined} autoComplete="organization" autoFocus />
        <Text label="Your name" value={form.name} set={update('name')} error={error?.field === 'name' ? error.message : undefined} autoComplete="name" />
      </>}
      <Text label="Email" type="email" value={form.email} set={update('email')} error={error?.field === 'email' ? error.message : undefined} autoComplete="email" autoFocus={mode === 'login'} />
      <Text label="Password" type="password" value={form.password} set={update('password')} error={error?.field === 'password' ? error.message : undefined} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} hint={mode === 'signup' ? 'Use at least 10 characters.' : undefined} />
      <button className="btn pri" disabled={busy}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'}</button>
      <button type="button" className="btn plain" onClick={() => switchMode(mode === 'signup' ? 'login' : 'signup')}>
        {mode === 'signup' ? 'Already have an account? Sign in' : 'New to FileIt? Create account'}
      </button>
    </form>
  </Dialog>;
}
