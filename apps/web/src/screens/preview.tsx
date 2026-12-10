import { Check, Menu, X } from 'lucide-react';
import { useState } from 'react';
import { inr, Msg, Page } from '../ui';

// The public entry point is an illustrative view of the workspace. It never
// calls a protected API or displays another organisation's accounting data.
export function Preview({ liveError, onRetry }: { liveError?: string; onRetry?: () => void }) {
  const [menu, setMenu] = useState(false);
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <header className={`shell ${menu ? 'open' : ''}`}>
        <div className="shell-in">
          <a className="brand" href="#/" onClick={() => setMenu(false)}>
            <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><rect x="1" y="1" width="24" height="24" rx="6" fill="none" stroke="#8FCBAE" strokeWidth="1.6" /><path d="M7 13.5l4 4 8-9" fill="none" stroke="#8FCBAE" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>Bahi
          </a>
          <button className="chip burger" aria-expanded={menu} aria-label={menu ? 'Close menu' : 'Open menu'} onClick={() => setMenu(!menu)}>{menu ? <X size={18} /> : <Menu size={18} />}</button>
          <nav className="nav" aria-label="Primary"><a href="#/" aria-current="page" onClick={() => setMenu(false)}>Home</a></nav>
          <div className="row tools"><span className="chip">Sample company</span></div>
        </div>
      </header>
      <main id="main" tabIndex={-1} style={{ outline: 'none' }}>
        <Page title="Your business at a glance" lead="Sample dashboard. These figures are illustrative and are not live company data.">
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
    </>
  );
}
