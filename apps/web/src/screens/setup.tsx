import { FormEvent, useState } from 'react';
import { ApiError, call, post, today, useGet } from '../api';
import { Area, Dialog, Load, Msg, Page, Select, Text, useApp } from '../ui';
import { STATES } from '@bahi/shared';

const states = (): [string, string][] => Object.entries(STATES).sort((a, b) => a[1].localeCompare(b[1]));
const fy = () => { const d = today(); return `${Number(d.slice(5, 7)) >= 4 ? d.slice(0, 4) : Number(d.slice(0, 4)) - 1}-04-01`; };

export function NewCompany({ first, onDone }: { first?: boolean; onDone: (id: string) => void }) {
  const [f, set] = useState({ name: '', stateCode: '24', booksFrom: fy(), gstin: '' });
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const [made, setMade] = useState('');
  const up = (p: Partial<typeof f>) => set({ ...f, ...p });
  const e = (k: string) => (err?.field === k ? err.message : undefined);
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    setBusy(true); setErr(null);
    try {
      // A wrong GSTIN must not leave a second company behind when the form is sent again.
      const id = made || (await post('/companies', { name: f.name, stateCode: f.stateCode, booksFrom: f.booksFrom })).id;
      setMade(id);
      if (f.gstin) await post(`/companies/${id}/gst-registrations`, { gstin: f.gstin });
      const groups = await call<any[]>('GET', `/companies/${id}/groups`);
      for (const [name, g] of [['Sales', 'Sales Accounts'], ['Purchases', 'Purchase Accounts']]) {
        await post(`/companies/${id}/ledgers`, { name, groupId: groups.find((x) => x.name === g).id }).catch((x) => { if ((x as ApiError).code !== 'DUPLICATE_NAME') throw x; });
      }
      onDone(id);
    } catch (x) { setErr(x as ApiError); setBusy(false); }
  };
  return (
    <Page title={first ? 'Set up your first company' : 'New company'} lead="The standard groups, voucher types and tax ledgers are created for you. You can have several companies and several GSTINs.">
      <form className="panel" style={{ maxWidth: 640 }} onSubmit={save} noValidate>
        {err && !err.field && <Msg kind="bad">{err.message}</Msg>}
        <Text label="Company name" value={f.name} set={(v) => up({ name: v })} error={e('name')} disabled={!!made} autoFocus />
        <div className="grid"><Select label="State" value={f.stateCode} set={(v) => up({ stateCode: v })} options={states()} /><Text label="Books begin on" type="date" value={f.booksFrom} set={(v) => up({ booksFrom: v })} error={e('booksFrom')} disabled={!!made} /></div>
        <Text label="GSTIN" value={f.gstin} set={(v) => up({ gstin: v.toUpperCase().trim() })} error={e('gstin')} maxLength={15} hint="Leave empty if the company isn't registered. You can add more later." />
        <div><button className="btn pri" disabled={busy || !f.name.trim()}>{busy ? 'Creating…' : 'Create company'}</button></div>
      </form>
    </Page>
  );
}

const ROLES: [string, string][] = [['owner', 'Owner: everything'], ['admin', 'Admin: everything except owners'], ['accountant', 'Accountant: entries, masters and reports'], ['data_entry', 'Data entry: adds entries, changes own'], ['viewer', 'Viewer: reports only'], ['auditor', 'Auditor: reports and change history']];
const roleName = (r: string) => ROLES.find(([k]) => k === r)?.[1].split(':')[0] ?? r;

export function Setup() {
  const { base, company, regs, can, reloadMasters, me } = useApp();
  const [lock, setLock] = useState(company.lockedUntil ?? ''), [msg, setMsg] = useState<{ k: 'good' | 'bad'; t: string } | null>(null);
  const [addReg, setAddReg] = useState(false), [addUser, setAddUser] = useState(false), [place, setPlace] = useState<any>(null);
  const members = useGet<any[]>(can('users.manage') ? `${base}/members` : null);
  const log = useGet<any[]>(can('editlog.view') ? `${base}/edit-log?limit=30` : null);
  const run = async (f: () => Promise<unknown>, ok: string) => { try { await f(); setMsg({ k: 'good', t: ok }); reloadMasters(); members.reload(); log.reload(); } catch (e) { setMsg({ k: 'bad', t: (e as Error).message }); } };
  return (
    <Page title="Set up" lead={company.name}>
      {msg && <Msg kind={msg.k}>{msg.t}</Msg>}
      <div className="halves">
        <section className="sched" aria-labelledby="g"><div className="sched-h"><h2 id="g">GST registrations</h2>{can('company.manage') && <button className="btn" onClick={() => setAddReg(true)}>Add GSTIN</button>}</div>
          {regs.length ? regs.map((r) => <div className="ln" key={r.id}><span>{r.label ? `${r.label}, ` : ''}{r.stateName}</span><span>{r.gstin}{can('company.manage') && <button className="btn plain" aria-label={`Details of ${r.gstin}`} onClick={() => setPlace(r)}>Details</button>}</span></div>) : <div className="ln"><span>Not registered for GST yet.</span><span /></div>}</section>
        <section className="sched" aria-labelledby="l"><div className="sched-h"><h2 id="l">Lock the books</h2></div>
          <div style={{ padding: 18, display: 'grid', gap: 12 }}><Text label="No changes up to and including" type="date" value={lock} set={setLock} hint="Entries, invoices and stock on or before this date can't be added, changed or cancelled." />
            <div className="row"><button className="btn pri" disabled={!can('company.manage') || lock === (company.lockedUntil ?? '')} onClick={() => run(() => call('PATCH', base, { lockedUntil: lock || null }), lock ? 'Books locked.' : 'Books unlocked.')}>Save lock date</button></div></div></section>
      </div>
      {can('company.manage') && <section className="sched" aria-labelledby="cl"><div className="sched-h"><h2 id="cl">Credit limits</h2></div>
        <div style={{ padding: 18, maxWidth: 520 }}><Select label="When a sales invoice takes a customer over their limit" value={company.creditLimitMode} set={(v) => run(() => call('PATCH', base, { creditLimitMode: v }), v === 'block' ? 'Sales over the limit are now blocked.' : 'Sales over the limit now show a warning.')} options={[['warn', 'Warn and allow it'], ['block', 'Block it']]} /></div></section>}
      {can('company.manage') && <section className="sched" aria-labelledby="vc"><div className="sched-h"><h2 id="vc">Correcting posted entries</h2></div>
        <div style={{ padding: 18, maxWidth: 520 }}><Select label="When a posted voucher is wrong" value={company.voucherCorrection} set={(v) => run(() => call('PATCH', base, { voucherCorrection: v }), v === 'reverse_only' ? 'Posted entries can now only be reversed.' : 'Posted entries can be altered again in open periods.')} options={[['alter', 'Alter or cancel it while the period is open'], ['reverse_only', 'Never change it: post a reversal or a note']]} /></div></section>}
      {can('company.manage') && <PrintedDetails onSaved={() => run(async () => undefined, 'Invoice details saved. New invoices will show them.')} />}
      {place && <Dialog title={`Details of ${place.gstin}`} onClose={() => setPlace(null)}><PlaceForm reg={place} onClose={() => setPlace(null)} onDone={() => { setPlace(null); reloadMasters(); setMsg({ k: 'good', t: 'Details saved. New invoices will show them.' }); }} /></Dialog>}
      {can('users.manage') && <section className="sched" aria-labelledby="p"><div className="sched-h"><h2 id="p">People and access</h2><button className="btn" onClick={() => setAddUser(true)}>Add person</button></div>
        <Load q={members}>{(ms) => <div className="tw"><table><thead><tr><th>Name</th><th>Email</th><th>Access in this company</th><th>Can post up to</th><th>Can approve up to</th></tr></thead>
          <tbody>{ms.map((m) => <tr key={m.userId ?? m.id}><td>{m.name}{m.email === me.email && <span className="muted"> (you)</span>}</td><td>{m.email}</td><td>{m.email === me.email ? roleName(m.role) : <select className="in" style={{ maxWidth: 360 }} aria-label={`Access for ${m.name}`} value={m.role} onChange={(e) => run(() => call('PATCH', `${base}/members/${m.userId ?? m.id}`, { role: e.target.value }), `${m.name} is now ${roleName(e.target.value)}.`)}>{ROLES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>}</td>
            {(['postLimit', 'approveLimit'] as const).map((k) => <td key={k}>{m.role === 'owner' ? <span className="muted">No limit</span> : <input className="in num" inputMode="decimal" style={{ maxWidth: 160 }} aria-label={`${k === 'postLimit' ? 'Posting' : 'Approval'} limit for ${m.name}`} placeholder="No limit" defaultValue={m[k] ?? ''}
              onBlur={(e) => { const v = e.target.value.trim(); if (v !== (m[k] ?? '')) run(() => call('PATCH', `${base}/members/${m.userId ?? m.id}`, { [k]: v || null }), v ? `${m.name} can now ${k === 'postLimit' ? 'post' : 'approve'} up to ₹${v}.` : `${m.name} has no ${k === 'postLimit' ? 'posting' : 'approval'} limit now.`); }} />}</td>)}</tr>)}</tbody></table></div>}</Load></section>}
      {can('editlog.view') && <section className="sched" aria-labelledby="h"><div className="sched-h"><h2 id="h">Change history</h2><span>Can't be edited or turned off</span></div>
        <Load q={log}>{(es) => <div className="tw"><table><thead><tr><th>When</th><th>What</th><th>Change</th></tr></thead><tbody>{es.map((x) => <tr key={x.id}><td style={{ whiteSpace: 'nowrap' }}>{new Date(x.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}</td><td>{x.entity.replace('_', ' ')} {x.after?.number ?? x.after?.name ?? x.after?.gstin ?? x.before?.name ?? ''}</td><td>{{ create: 'Created', alter: 'Changed', cancel: 'Cancelled', delete: 'Deleted' }[x.action as 'create']}</td></tr>)}</tbody></table></div>}</Load></section>}
      {addReg && <Ask title="Add GSTIN" fields={[['gstin', 'GSTIN', 'Each GSTIN gets its own tax ledgers and invoice series.'], ['label', 'Short name', 'For example Mumbai. Optional.']]} onClose={() => setAddReg(false)} save={(v) => post(`${base}/gst-registrations`, { gstin: v.gstin.toUpperCase().trim(), label: v.label || undefined })} done={() => { setAddReg(false); reloadMasters(); setMsg({ k: 'good', t: 'GSTIN added.' }); }} />}
      {addUser && <Ask title="Add person" fields={[['name', 'Name', ''], ['email', 'Email', ''], ['password', 'First password', 'At least 10 characters. Ask them to change it.']]} role onClose={() => setAddUser(false)} save={(v) => post(`${base}/members`, v)} done={() => { setAddUser(false); members.reload(); setMsg({ k: 'good', t: 'Person added.' }); }} />}
    </Page>
  );
}

function PrintedDetails({ onSaved }: { onSaved: () => void }) {
  const { base, company } = useApp();
  const [f, set] = useState({ address: company.address ?? '', phone: company.phone ?? '', email: company.email ?? '', bankDetails: company.bankDetails ?? '', invoiceTerms: company.invoiceTerms ?? '' });
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const up = (p: Partial<typeof f>) => set({ ...f, ...p });
  const e = (k: string) => (err?.field === k ? err.message : undefined);
  const save = async (ev: FormEvent) => {
    ev.preventDefault(); setBusy(true); setErr(null);
    try { await call('PATCH', base, f); onSaved(); } catch (x) { setErr(x as ApiError); }
    setBusy(false);
  };
  return (
    <section className="sched" aria-labelledby="pi"><div className="sched-h"><h2 id="pi">On your invoices</h2><span>Invoices already made keep what they had</span></div>
      <form style={{ padding: 18, display: 'grid', gap: 16 }} onSubmit={save} noValidate>
        {err && !err.field && <Msg kind="bad">{err.message}</Msg>}
        <div className="grid"><Area label="Address" value={f.address} set={(v) => up({ address: v })} error={e('address')} maxLength={500} />
          <Area label="Bank details for payment" value={f.bankDetails} set={(v) => up({ bankDetails: v })} error={e('bankDetails')} maxLength={500} />
          <Area label="Terms" value={f.invoiceTerms} set={(v) => up({ invoiceTerms: v })} error={e('invoiceTerms')} maxLength={1000} /></div>
        <div className="grid"><Text label="Phone" value={f.phone} set={(v) => up({ phone: v })} error={e('phone')} maxLength={40} /><Text label="Email" type="email" value={f.email} set={(v) => up({ email: v })} error={e('email')} /></div>
        <div className="row"><button className="btn" disabled={busy}>Save invoice details</button></div>
      </form></section>
  );
}

function PlaceForm({ reg, onClose, onDone }: { reg: any; onClose: () => void; onDone: () => void }) {
  const { base } = useApp();
  const [address, setAddress] = useState<string>(reg.address ?? ''), [lutRef, setLut] = useState<string>(reg.lutRef ?? ''), [err, setErr] = useState('');
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    try { await call('PATCH', `${base}/gst-registrations/${reg.id}`, { address, lutRef }); onDone(); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <form style={{ display: 'grid', gap: 16 }} onSubmit={save} noValidate>
      <Area label="Address of this place of business" value={address} set={setAddress} error={err || undefined} maxLength={500} hint="Leave empty to print the company address." autoFocus />
      <Text label="LUT or bond number" value={lutRef} set={setLut} maxLength={60} hint="For exports and SEZ sales without tax. It prints on those invoices." />
      <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri">Save details</button></div>
    </form>
  );
}

function Ask({ title, fields, role, onClose, save, done }: { title: string; fields: [string, string, string][]; role?: boolean; onClose: () => void; save: (v: Record<string, string>) => Promise<unknown>; done: () => void }) {
  const [v, set] = useState<Record<string, string>>({ ...Object.fromEntries(fields.map(([k]) => [k, ''])), ...(role ? { role: 'accountant' } : {}) });
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setErr(null); try { await save(v); done(); } catch (x) { setErr(x as ApiError); setBusy(false); } };
  return (
    <Dialog title={title} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={go} noValidate>
      {err && !fields.some(([k]) => k === err.field) && <Msg kind="bad">{err.message}</Msg>}
      {fields.map(([k, t, h], i) => <Text key={k} label={t} hint={h || undefined} value={v[k]} type={k === 'password' ? 'password' : k === 'email' ? 'email' : 'text'} autoComplete={k === 'password' ? 'new-password' : 'off'} set={(x) => set({ ...v, [k]: x })} error={err?.field === k ? err.message : undefined} autoFocus={i === 0} />)}
      {role && <Select label="Access" value={v.role} set={(x) => set({ ...v, role: x })} options={ROLES} />}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri" disabled={busy}>Save</button></div></form></Dialog>
  );
}
