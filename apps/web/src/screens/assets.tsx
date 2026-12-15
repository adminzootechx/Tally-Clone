import { Plus } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { ApiError, nice, post, today, useGet } from '../api';
import { Dialog, Empty, fig, Load, Msg, Page, Select, Text, useApp } from '../ui';

/** Fixed asset register with depreciation runs. Buying or selling an asset stays an ordinary voucher. */
export function FixedAssets() {
  const { base, can, go } = useApp();
  const [asOf, setAsOf] = useState(today()), [add, setAdd] = useState(false), [runTo, setRunTo] = useState(today());
  const [dispose, setDispose] = useState<any>(null), [msg, setMsg] = useState<{ k: 'good' | 'bad'; t: string } | null>(null), [busy, setBusy] = useState(false);
  const q = useGet<any>(asOf ? `${base}/fixed-assets?asOf=${asOf}` : null);
  const run = async () => {
    setBusy(true); setMsg(null);
    try { const r = await post<any>(`${base}/fixed-assets/depreciation`, { upTo: runTo }); q.reload(); setMsg({ k: 'good', t: `Depreciation posted as ${r.voucher.number}.` }); go('/vouchers/' + r.voucher.id); }
    catch (e) { setMsg({ k: 'bad', t: (e as Error).message }); }
    setBusy(false);
  };
  return (
    <Page title="Fixed assets" lead="What the business owns for the long run, what it cost, and what it is worth after depreciation."
      actions={can('masters.manage') && <button className="btn pri" onClick={() => setAdd(true)}><Plus size={18} aria-hidden /> New asset</button>}>
      {msg && <Msg kind={msg.k}>{msg.t}</Msg>}
      <div className="grid" style={{ maxWidth: 700 }}><Text label="As at" type="date" value={asOf} set={setAsOf} />
        {can('voucher.create') && <><Text label="Depreciate up to" type="date" value={runTo} set={setRunTo} hint="Posts one journal for everything not yet depreciated." />
          <div style={{ alignSelf: 'end' }}><button className="btn" disabled={busy || !runTo} onClick={run}>Run depreciation</button></div></>}</div>
      <div className="sched"><Load q={q}>{(r) => r.assets.length ? <div className="tw"><table>
        <thead><tr><th>Asset</th><th className="opt">Tag</th><th className="opt">Where, with whom</th><th>Bought</th><th>Method</th><th className="num">Cost</th><th className="num">Depreciation</th><th className="num">Book value</th>{can('masters.manage') && <th><span className="sr">Actions</span></th>}</tr></thead>
        <tbody>{r.assets.map((a: any) => <tr key={a.id}>
          <td>{a.name}{a.status === 'disposed' && <span className="muted"> (disposed {nice(a.disposedOn)})</span>}<div className="muted">{a.depreciatedTo ? `Depreciated to ${nice(a.depreciatedTo)}` : 'Not depreciated yet'}</div></td>
          <td className="opt">{a.tag}</td><td className="opt">{[a.location, a.custodian].filter(Boolean).join(', ')}</td><td>{nice(a.purchaseDate)}</td>
          <td>{a.method === 'slm' ? `Straight line, ${a.lifeMonths} months` : `Written down, ${Number(a.ratePct)}% a year`}</td>
          <td className="num">{fig(a.cost)}</td><td className="num">{fig(a.depreciation)}</td><td className="num">{fig(a.bookValue)}</td>
          {can('masters.manage') && <td>{a.status === 'active' && <button className="btn plain" onClick={() => setDispose(a)}>Dispose</button>}</td>}</tr>)}</tbody>
        <tfoot><tr><td colSpan={5}>Total</td><td className="num"><span>{fig(r.totals.cost)}</span></td><td className="num"><span>{fig(r.totals.depreciation)}</span></td><td className="num"><span>{fig(r.totals.bookValue)}</span></td>{can('masters.manage') && <td />}</tr></tfoot></table></div>
        : <Empty text="Record a fixed asset after booking its purchase to an asset ledger." />}</Load></div>
      {add && <NewAsset onClose={() => setAdd(false)} onDone={() => { setAdd(false); q.reload(); }} />}
      {dispose && <DisposeDialog a={dispose} onClose={() => setDispose(null)} onDone={() => { setDispose(null); q.reload(); setMsg({ k: 'good', t: `${dispose.name} marked disposed. Book the sale or write-off as a voucher.` }); }} />}
    </Page>
  );
}

function NewAsset({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { base, ledgers, groupOf } = useApp();
  const assetL = ledgers.filter((l) => l.active && groupOf(l)?.nature === 'asset' && !groupOf(l)?.behavesAs);
  const expL = ledgers.filter((l) => l.active && groupOf(l)?.nature === 'expense');
  const [f, set] = useState({ name: '', tag: '', assetLedgerId: assetL.find((l) => groupOf(l)?.name === 'Fixed Assets')?.id ?? '', depreciationLedgerId: expL.find((l) => /depreciation/i.test(l.name))?.id ?? '',
    purchaseDate: today(), cost: '', salvage: '', method: 'slm', lifeMonths: '60', ratePct: '15', location: '', custodian: '' });
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const up = (p: Partial<typeof f>) => set({ ...f, ...p }), e = (k: string) => (err?.field === k ? err.message : undefined);
  const submit = async (ev: FormEvent) => {
    ev.preventDefault(); setBusy(true); setErr(null);
    try {
      await post(`${base}/fixed-assets`, { ...f, tag: f.tag || undefined, salvage: f.salvage || undefined, location: f.location || undefined, custodian: f.custodian || undefined,
        ...(f.method === 'slm' ? { lifeMonths: Number(f.lifeMonths), ratePct: undefined } : { ratePct: f.ratePct, lifeMonths: undefined }) });
      onDone();
    } catch (x) { setErr(x as ApiError); setBusy(false); }
  };
  return <Dialog title="New fixed asset" onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={submit} noValidate>
    {err && !err.field && <Msg kind="bad">{err.message}</Msg>}
    <div className="grid"><Text label="Name" value={f.name} set={(v) => up({ name: v })} error={e('name')} autoFocus maxLength={200} /><Text label="Tag (optional)" value={f.tag} set={(v) => up({ tag: v })} error={e('tag')} maxLength={50} /></div>
    <div className="grid"><Select label="Asset ledger" value={f.assetLedgerId} set={(v) => up({ assetLedgerId: v })} options={[['', 'Choose'], ...assetL.map((l): [string, string] => [l.id, l.name])]} />
      <Select label="Depreciation goes to" value={f.depreciationLedgerId} set={(v) => up({ depreciationLedgerId: v })} options={[['', 'Choose'], ...expL.map((l): [string, string] => [l.id, l.name])]} /></div>
    {(e('assetLedgerId') || e('depreciationLedgerId')) && <Msg kind="bad">{e('assetLedgerId') ?? e('depreciationLedgerId')}</Msg>}
    <div className="grid"><Text label="Bought on" type="date" value={f.purchaseDate} set={(v) => up({ purchaseDate: v })} error={e('purchaseDate')} /><Text label="Cost" inputMode="decimal" value={f.cost} set={(v) => up({ cost: v })} error={e('cost')} /><Text label="Salvage value" inputMode="decimal" value={f.salvage} set={(v) => up({ salvage: v })} error={e('salvage')} hint="Left at the end of its life." /></div>
    <div className="grid"><Select label="Method" value={f.method} set={(v) => up({ method: v })} options={[['slm', 'Straight line'], ['wdv', 'Written-down value']]} />
      {f.method === 'slm' ? <Text label="Useful life in months" inputMode="numeric" value={f.lifeMonths} set={(v) => up({ lifeMonths: v.replace(/\D/g, '') })} error={e('lifeMonths')} />
        : <Text label="Rate a year (%)" inputMode="decimal" value={f.ratePct} set={(v) => up({ ratePct: v })} error={e('ratePct')} />}</div>
    <div className="grid"><Text label="Location" value={f.location} set={(v) => up({ location: v })} maxLength={200} /><Text label="Custodian" value={f.custodian} set={(v) => up({ custodian: v })} maxLength={200} /></div>
    <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri" disabled={busy || !f.name.trim()}>Save asset</button></div>
  </form></Dialog>;
}

function DisposeDialog({ a, onClose, onDone }: { a: any; onClose: () => void; onDone: () => void }) {
  const { base } = useApp();
  const [date, setDate] = useState(today()), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (ev: FormEvent) => { ev.preventDefault(); setBusy(true); try { await post(`${base}/fixed-assets/${a.id}/dispose`, { date }); onDone(); } catch (x) { setErr((x as Error).message); setBusy(false); } };
  return <Dialog title={`Dispose of ${a.name}`} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={submit} noValidate>
    {err && <Msg kind="bad">{err}</Msg>}
    <Text label="Sold or scrapped on" type="date" value={date} set={setDate} hint="Depreciation stops on this date. Book the sale proceeds and any gain or loss as a voucher." />
    <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Keep it</button><button className="btn warn" disabled={busy || !date}>Mark disposed</button></div>
  </form></Dialog>;
}
