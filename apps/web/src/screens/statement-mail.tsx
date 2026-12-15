import { FormEvent, useState } from 'react';
import { ApiError, call, nice, post, sendFile, useGet } from '../api';
import { Dialog, Empty, Load, Msg, Text, useApp } from '../ui';

/** Statements by email for one bank account: the address to forward to, and what arrived. */
export function StatementMail({ bank, onImported }: { bank: { id: string; name: string }; onImported: () => void }) {
  const { base, can } = useApp();
  const B = `${base}/bank/${bank.id}`, q = useGet<any>(`${B}/mail`);
  const [edit, setEdit] = useState(false), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ k: 'good' | 'bad'; t: string } | null>(null);
  const act = async (f: () => Promise<string>) => { setBusy(true); setMsg(null); try { setMsg({ k: 'good', t: await f() }); q.reload(); } catch (e) { setMsg({ k: 'bad', t: (e as Error).message }); } setBusy(false); };
  const check = () => act(async () => {
    const r = await post<any>(`${B}/mail/check`, {}); onImported();
    return r.checked ? `${r.checked} new ${r.checked === 1 ? 'email' : 'emails'}: ${r.imported} imported, ${r.attention} need attention.` : 'No new statement emails.';
  });
  return (
    <section className="sched" aria-labelledby="sm"><div className="sched-h"><h2 id="sm">Statements by email</h2>
      {q.data?.on && <button className="btn" disabled={busy || !q.data.available} onClick={check}>{busy ? 'Checking…' : 'Check now'}</button>}</div>
      {msg && <div style={{ padding: '12px 18px 0' }}><Msg kind={msg.k}>{msg.t}</Msg></div>}
      <Load q={q}>{(x) => !x.on ? <div style={{ padding: 18, display: 'grid', gap: 12, justifyItems: 'start' }}>
        <p style={{ margin: 0 }}>Forward your bank's statement emails to a private address and FileIt adds them here every morning, ready to match. It never posts an entry by itself.</p>
        {!x.available ? <p className="hint">The statements mailbox isn't set up on the server yet.</p> : can('company.manage') ? <button className="btn" onClick={() => setEdit(true)}>Set up</button> : <p className="hint">Ask an owner or admin to set this up.</p>}</div>
        : <>
          <div style={{ padding: 18, display: 'grid', gap: 10 }}>
            <div className="field"><label htmlFor="sm-a">Forward this account's statement emails to</label><input id="sm-a" className="in" readOnly value={x.address ?? ''} onFocus={(e) => e.target.select()} /></div>
            <div className="row"><button className="btn plain" onClick={() => navigator.clipboard.writeText(x.address).then(() => setMsg({ k: 'good', t: 'Address copied.' }), () => setMsg({ k: 'bad', t: 'Select the address and copy it.' }))}>Copy address</button>
              {can('company.manage') && <button className="btn plain" onClick={() => setEdit(true)}>Senders and password</button>}</div>
            <p className="hint">Accepted from {x.senders.join(', ')}. {x.hasPassword ? 'A PDF password is saved.' : 'No PDF password is saved.'} Keep this address private.</p></div>
          {x.mails.length ? <div className="tw"><table><thead><tr><th>Received</th><th>Email</th><th>Result</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{x.mails.map((m: any) => { const open = m.outcome === 'attention' && !m.dismissedAt; return <tr key={m.id}><td style={{ whiteSpace: 'nowrap' }}>{nice(m.receivedAt)}</td><td>{m.subject || 'No subject'}<div className="muted">{m.sender}</div></td>
              <td>{open && <strong>Needs attention. </strong>}{m.detail}</td><td>{open && <button className="btn plain" disabled={busy} onClick={() => act(async () => { await post(`${B}/mail/${m.id}/dismiss`, {}); return 'Marked as dealt with.'; })}>Mark done</button>}</td></tr>; })}</tbody></table></div>
            : <Empty text="No statement emails yet." />}</>}</Load>
      {edit && q.data && <Settings bank={bank} was={q.data} onClose={() => setEdit(false)} onDone={(t) => { setEdit(false); setMsg({ k: 'good', t }); q.reload(); }} />}
    </section>
  );
}

function Settings({ bank, was, onClose, onDone }: { bank: { id: string; name: string }; was: any; onClose: () => void; onDone: (t: string) => void }) {
  const { base } = useApp();
  const url = `${base}/bank/${bank.id}/mail`;
  const [from, setFrom] = useState<string>((was.senders ?? []).join(', ')), [pw, setPw] = useState(''), [clear, setClear] = useState(false), [off, setOff] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const go = async (f: () => Promise<unknown>, t: string) => { setBusy(true); setErr(null); try { await f(); onDone(t); } catch (e) { setErr(e as ApiError); setBusy(false); } };
  const save = (e: FormEvent) => { e.preventDefault(); go(() => call('PUT', url, { senders: from.split(/[\s,;]+/).filter(Boolean), ...(clear ? { password: null } : pw ? { password: pw } : {}) }), 'Saved. Forward a statement email to the address to try it.'); };
  return <Dialog title={`Statements by email, ${bank.name}`} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={save} noValidate autoComplete="off">
    {err && !err.field && <Msg kind="bad">{err.message}</Msg>}
    <Text label="Statements come from" value={from} set={setFrom} error={err?.field === 'senders' ? err.message : undefined} placeholder="hdfcbank.net" hint="The bank's address or domain as it appears in the email. Separate several with commas. Emails from anyone else are held." autoFocus />
    <div className="field"><label htmlFor="sm-p">PDF password</label><input id="sm-p" className="in" type="password" autoComplete="new-password" maxLength={128} value={pw} disabled={clear} placeholder={was.hasPassword ? 'Saved. Type to replace it' : 'Only if the PDF asks for one'} onChange={(e) => setPw(e.target.value)} />
      <span className="hint">{err?.field === 'password' ? err.message : "Stored encrypted and never shown again. This is the statement's password, not your net banking password."}</span></div>
    {was.hasPassword && <label className="check"><input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)} /> Remove the saved password</label>}
    <div className="row" style={{ justifyContent: 'space-between' }}>{was.on ? off ? <button type="button" className="btn warn" disabled={busy} onClick={() => go(() => call('DELETE', url), 'Turned off. The old address no longer works; imported lines are kept.')}>Yes, turn off</button> : <button type="button" className="btn plain" onClick={() => setOff(true)}>Turn off</button> : <span />}
      <div className="row"><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri" disabled={busy || !from.trim()}>Save</button></div></div>
  </form></Dialog>;
}

/** A PDF or Excel statement, read by the server. */
export function FileStatement({ bankId, onDone }: { bankId: string; onDone: (r: { added: number; skipped: number }) => void }) {
  const { base } = useApp();
  const [f, setF] = useState<File | null>(null), [pw, setPw] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr('');
    try { onDone(await sendFile(`${base}/bank/${bankId}/statement-file`, f!, pw ? { 'X-File-Password': encodeURIComponent(pw) } : {})); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return <div style={{ display: 'grid', gap: 12, borderTop: '1px solid var(--rule-soft)', paddingTop: 14 }}>
    <div className="field"><label htmlFor="pdfx">Or a PDF or Excel (.xlsx) statement</label><input id="pdfx" className="in" style={{ paddingTop: 8 }} type="file" accept=".pdf,.xlsx,application/pdf" onChange={(e) => { setF(e.target.files?.[0] ?? null); setErr(''); }} /></div>
    {f && <div className="field"><label htmlFor="pdfp">PDF password, if it has one</label><input id="pdfp" className="in" type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} /><span className="hint">Left empty, the password saved for this account is used.</span></div>}
    {err && <Msg kind="bad">{err}</Msg>}
    {f && <div className="row"><button type="button" className="btn pri" disabled={busy} onClick={go}>{busy ? 'Reading…' : 'Read and import'}</button></div>}
  </div>;
}
