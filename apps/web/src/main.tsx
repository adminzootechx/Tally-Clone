import { Inventory } from './screens/inventory';
import { Trade } from './screens/trade';
import { LogOut, Menu, Plus, Search, X } from 'lucide-react';
import { StrictMode, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { call, Company, Group, Item, Ledger, Me, Reg, setToken, signedIn, useGet, VType } from './api';
import { Preview } from './screens/preview';
import { Banking } from './screens/banking';
import { CostCentresPage } from './screens/costs';
import { Recurring } from './screens/recurring';
import { FixedAssets } from './screens/assets';
import { ForeignCurrency } from './screens/currency';
import { Home } from './screens/home';
import { Invoice, InvoiceList, Proforma, ProformaList } from './screens/invoice';
import { Items, Ledgers, Statement, StockJournal } from './screens/masters';
import { Reports } from './screens/reports';
import { NewCompany, Setup } from './screens/setup';
import { VoucherDrafts, VoucherEntry, VoucherList } from './screens/vouchers';
import { App, AppCtx, Combo, Dialog, Msg, Skeleton } from './ui';
import './styles.css';

const useHash = () => {
  const [h, set] = useState(location.hash.slice(1) || '/');
  useEffect(() => {
    const f = () => { set(location.hash.slice(1) || '/'); scrollTo(0, 0); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return h;
};
const go = (h: string) => { location.hash = h; };

const NAV: [string, string, string[]][] = [
  ['/', 'Home', ['dashboard.view']], ['/vouchers', 'Vouchers', ['voucher.create', 'report.view']], ['/sales', 'Sales', ['voucher.create', 'report.view']],
  ['/purchases', 'Purchases', ['voucher.create', 'report.view']], ['/ledgers', 'Ledgers', ['report.view', 'masters.manage']],
  ['/stock', 'Stock', ['report.view', 'masters.manage']], ['/banking', 'Banking', ['voucher.alter_any', 'report.view']], ['/reports', 'Reports', ['report.view']], ['/setup', 'Set up', ['company.manage', 'users.manage']],
];
const FKEYS: Record<string, string> = { F4: '/vouchers/new/contra', F5: '/vouchers/new/payment', F6: '/vouchers/new/receipt', F7: '/vouchers/new/journal', F8: '/sales/new', F9: '/purchases/new' };

function Root() {
  const [, refreshAuth] = useState(0);
  const inside = signedIn();
  const me = useGet<Me>(inside ? '/me' : null);
  const [coId, setCo] = useState<string | null>(() => { try { return localStorage.getItem('bahi.company'); } catch { return null; } });
  const pick = (id: string) => { try { localStorage.setItem('bahi.company', id); } catch { /* remembered for this visit only */ } setCo(id); go('/'); };
  if (!inside) return <Preview onAuthenticated={() => refreshAuth((n) => n + 1)} />;
  if (me.error) return <Preview liveError={me.error} onRetry={me.reload} />;
  if (!me.data) return <main><Skeleton /></main>;
  const co = me.data.companies.find((c) => c.id === coId) ?? me.data.companies[0];
  if (!co) return <main><NewCompany first onDone={(id) => { me.reload(); pick(id); }} /></main>;
  return <Workspace key={co.id} me={me.data} co={co} pick={pick} reloadMe={me.reload} />;
}

function Workspace({ me, co, pick, reloadMe }: { me: Me; co: Company; pick: (id: string) => void; reloadMe: () => void }) {
  const hash = useHash();
  const base = `/companies/${co.id}`;
  const ledgers = useGet<Ledger[]>(base + '/ledgers'), groups = useGet<Group[]>(base + '/groups'), items = useGet<Item[]>(base + '/items');
  const regs = useGet<Reg[]>(base + '/gst-registrations'), types = useGet<VType[]>(base + '/voucher-types'), company = useGet<any>(base);
  const [menu, setMenu] = useState(false), [find, setFind] = useState(false);
  const can = useCallback((p: string) => co.permissions.includes(p), [co]);
  const reloadMasters = useCallback(() => { [ledgers, groups, items, regs, types, company].forEach((q) => q.reload()); }, []); // eslint-disable-line
  // Keep the last good copy while a reload is in flight.
  const ctx = useMemo<AppCtx | null>(() => {
    if (!ledgers.data || !groups.data || !items.data || !regs.data || !types.data || !company.data) return null;
    const g = new Map(groups.data.map((x) => [x.id, x]));
    return { me, co, base, can, go, ledgers: ledgers.data, groups: groups.data, items: items.data, regs: regs.data, types: types.data, company: company.data, reloadMasters, groupOf: (l) => g.get(l.groupId) };
  }, [ledgers.data, groups.data, items.data, regs.data, types.data, company.data, me, co, base, can, reloadMasters]);

  useEffect(() => {
    const f = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setFind(true); return; }
      if (FKEYS[e.key] && !e.ctrlKey && !e.altKey && !e.shiftKey && can('voucher.create') && !document.querySelector('dialog[open]')) { e.preventDefault(); go(FKEYS[e.key]); }
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, [can]);
  useEffect(() => setMenu(false), [hash]);

  const nav = NAV.filter(([, , p]) => p.some(can));
  const at = (p: string) => (p === '/' ? hash === '/' : hash === p || hash.startsWith(p + '/'));
  const signOut = async () => { await call('POST', '/auth/logout').catch(() => undefined); setToken(null); location.hash = '/'; location.reload(); };
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <header className={`shell ${menu ? 'open' : ''}`}>
        <div className="shell-in">
          <a className="brand" href="#/">
            <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><rect x="1" y="1" width="24" height="24" rx="6" fill="none" stroke="#8FCBAE" strokeWidth="1.6" /><path d="M7 13.5l4 4 8-9" fill="none" stroke="#8FCBAE" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>FileIt
          </a>
          <button className="chip burger" aria-expanded={menu} aria-label={menu ? 'Close menu' : 'Open menu'} onClick={() => setMenu(!menu)}>{menu ? <X size={18} /> : <Menu size={18} />}</button>
          <nav className="nav" aria-label="Primary">{nav.map(([p, t]) => <a key={p} href={'#' + p} aria-current={at(p) ? 'page' : undefined}>{t}</a>)}</nav>
          <div className="row tools">
            <select className="chip" aria-label="Company" value={co.id} onChange={(e) => (e.target.value === '+' ? go('/new-company') : pick(e.target.value))}>
              {me.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="+">New company…</option>
            </select>
            <button className="chip" onClick={() => setFind(true)}><Search size={16} aria-hidden /> Find <span style={{ opacity: 0.75 }}>Ctrl K</span></button>
            <button className="chip" onClick={signOut} aria-label={`Sign out ${me.name}`} title={`Sign out ${me.name}`}><LogOut size={16} /></button>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} style={{ outline: 'none' }}>
        {ctx ? <App value={ctx}><Screen hash={hash} onCompany={(id) => { reloadMe(); pick(id); }} />{find && <Find onClose={() => setFind(false)} nav={nav} />}</App>
          : [ledgers, groups, items, regs, types, company].some((q) => q.error) ? <Msg kind="bad">{ledgers.error ?? groups.error ?? items.error ?? regs.error ?? types.error ?? company.error} <button className="btn plain" onClick={reloadMasters}>Try again</button></Msg> : <Skeleton />}
      </main>
      {ctx && can('voucher.create') && !/\/(new|edit|correct)\b/.test(hash) && <a className="btn pri fab" href="#/vouchers/new/payment"><Plus size={20} aria-hidden /> New voucher</a>}
    </>
  );
}

function Screen({ hash, onCompany }: { hash: string; onCompany: (id: string) => void }) {
  const [, a = '', b = '', c = ''] = hash.split('/');
  if (a === 'vouchers' && b === 'recurring') return <Recurring />;
  if (a === 'vouchers') return b === 'drafts' ? <VoucherDrafts key={c + hash.split('/')[4]} id={c || undefined} edit={hash.split('/')[4] === 'edit'} /> : b === 'new' ? <VoucherEntry key={c} base={c || 'payment'} /> : b ? <VoucherEntry key={b + c} base="" id={b} edit={c === 'edit'} /> : <VoucherList />;
  if (a === 'sales' || a === 'purchases') {
    if (b === 'orders' || (a === 'sales' && b === 'deliveries') || (a === 'purchases' && b === 'receipts')) return <Trade key={hash} kind={b === 'orders' ? (a === 'sales' ? 'sales_order' : 'purchase_order') : a === 'sales' ? 'delivery_note' : 'receipt_note'} id={c || undefined} />;
    if (a === 'sales' && b === 'proforma') {
      if (c === 'new') return <Proforma key="pf-new" />;
      if (c) {
        const sub = hash.split('/')[4];
        return <Proforma key={c + (sub ?? '')} id={c} edit={sub === 'edit'} />;
      }
      return <ProformaList />;
    }
    const kinds = a === 'sales' ? (['sales', 'credit_note'] as const) : (['purchase', 'debit_note'] as const);
    if (b === 'correct' && c) return <Invoice key={'fix' + c} kind={kinds[0]} correct={c} />;
    if (a === 'sales' && b === 'new' && c === 'proforma') {
      const pfId = hash.split('/')[4];
      return <Invoice key={'from-pf-' + pfId} kind="sales" fromProformaId={pfId} />;
    }
    if (b === 'new') return <Invoice key={a + c} kind={c ? kinds[1] : kinds[0]} against={c && c !== 'note' ? c : undefined} />;
    return b && b !== 'notes' ? <Invoice key={b} kind={kinds[0]} id={b} /> : <InvoiceList kind={b ? kinds[1] : kinds[0]} side={a} />;
  }
  if (a === 'ledgers') return b ? <Statement key={b} id={b} /> : <Ledgers />;
  if (a === 'cost-centres') return <CostCentresPage />;
  if (a === 'fixed-assets') return <FixedAssets />;
  if (a === 'currency') return <ForeignCurrency />;
  if (a === 'stock' && b === 'controls') return <Inventory />;
  if (a === 'stock') return b === 'journal' ? <StockJournal /> : <Items />;
  if (a === 'banking') return <Banking key={b} id={b || undefined} />;
  if (a === 'reports') return <Reports which={b || 'balance-sheet'} />;
  if (a === 'setup') return <Setup />;
  if (a === 'new-company') return <NewCompany onDone={onCompany} />;
  return <HomeOr />;
}
function HomeOr() {
  return <App.Consumer>{(x) => (x.can('dashboard.view') ? <Home /> : <VoucherList />)}</App.Consumer>;
}

function Find({ onClose, nav }: { onClose: () => void; nav: [string, string, string[]][] }) {
  return (
    <App.Consumer>{(x) => {
      const opts = [...nav.map(([p, t]) => ({ id: p, label: t, note: 'Page' })), { id: '/sales/proforma', label: 'Proforma invoices', note: 'Page' }, { id: '/fixed-assets', label: 'Fixed assets', note: 'Page' }, { id: '/currency', label: 'Foreign currency', note: 'Page' }, { id: '/vouchers/recurring', label: 'Recurring entries', note: 'Page' }, { id: '/cost-centres', label: 'Cost centres', note: 'Page' }, ...x.ledgers.map((l) => ({ id: '/ledgers/' + l.id, label: l.name, note: 'Ledger' })),
        ...['Trial Balance:trial-balance', 'Profit and Loss:profit-loss', 'Balance Sheet:balance-sheet', 'Day Book:day-book', 'Money to collect:receivable', 'Money to pay:payable', 'Cost centres:cost-centres', 'GST:gst', 'Books health:health'].map((s) => ({ id: '/reports/' + s.split(':')[1], label: s.split(':')[0], note: 'Report' }))];
      return <Dialog title="Find" onClose={onClose}><Combo label="Find a page, ledger or report" value="" options={opts} onPick={(id) => { onClose(); go(id); }} autoFocus /></Dialog>;
    }}</App.Consumer>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
