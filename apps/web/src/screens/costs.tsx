import { Plus } from 'lucide-react';
import type React from 'react';
import { FormEvent, useState } from 'react';
import { ApiError, call, CostCentres, post, useGet } from '../api';
import { Dialog, Empty, fig, Load, Msg, Page, Select, Text, useApp } from '../ui';

type Centre = CostCentres['centres'][number];

/** Cost categories (the axes: department, destination, salesperson) and the centres in each. */
export function CostCentresPage() {
  const { base, can } = useApp();
  const q = useGet<CostCentres>(`${base}/cost-centres`);
  const [adding, setAdding] = useState<'category' | { categoryId: string } | null>(null), [editing, setEditing] = useState<Centre | null>(null);
  const [msg, setMsg] = useState<{ k: 'good' | 'bad'; t: string } | null>(null);
  const manage = can('masters.manage');
  const del = async (c: Centre) => {
    try { await call('DELETE', `${base}/cost-centres/${c.id}`); setMsg({ k: 'good', t: `${c.name} deleted.` }); q.reload(); } catch (e) { setMsg({ k: 'bad', t: (e as Error).message }); }
  };
  return (
    <Page title="Cost centres" lead="Split expenses and income by department, destination, salesperson or anything else. Each category is its own way of splitting."
      actions={<>{can('report.view') && <a className="btn" href="#/reports/cost-centres">Cost centre report</a>}{manage && <button className="btn pri" onClick={() => setAdding('category')}><Plus size={18} aria-hidden /> New category</button>}</>}>
      {msg && <Msg kind={msg.k}>{msg.t}</Msg>}
      <Load q={q}>{(x) => x.categories.length ? <>{x.categories.map((k) => {
        const rows: { c: Centre; depth: number }[] = [];
        const walk = (parent: string | null, depth: number) => x.centres.filter((c) => c.categoryId === k.id && c.parentId === parent).forEach((c) => { rows.push({ c, depth }); walk(c.id, depth + 1); });
        walk(null, 0);
        return <section className="sched" key={k.id} aria-labelledby={'cat-' + k.id}>
          <div className="sched-h"><h2 id={'cat-' + k.id}>{k.name}</h2>{manage && <button className="btn" onClick={() => setAdding({ categoryId: k.id })}>Add centre</button>}</div>
          {rows.length ? <div className="tw"><table><tbody>{rows.map(({ c, depth }) => <tr key={c.id}>
            <td style={{ paddingLeft: 18 + depth * 18 }}>{c.name}{!c.active && <span className="muted"> (inactive)</span>}</td>
            {manage && <td className="num"><div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}>Edit</button><button className="btn plain" onClick={() => del(c)} aria-label={`Delete ${c.name}`}>Delete</button></div></td>}
          </tr>)}</tbody></table></div> : <Empty text="No centres in this category yet." />}
        </section>;
      })}<p className="hint">To split entries, turn on cost centres for a ledger from its page.</p></>
        : <div className="sched"><Empty text="Start with a category, such as Department or Destination.">{manage && <button className="btn pri" onClick={() => setAdding('category')}>New category</button>}</Empty></div>}</Load>
      {adding === 'category' && <NameDialog title="New cost category" label="Category name" onClose={() => setAdding(null)} save={(name) => post(`${base}/cost-categories`, { name })} onDone={() => { setAdding(null); q.reload(); }} />}
      {adding && adding !== 'category' && q.data && <CentreDialog cc={q.data} categoryId={adding.categoryId} onClose={() => setAdding(null)} onDone={() => { setAdding(null); q.reload(); }} />}
      {editing && q.data && <CentreDialog cc={q.data} categoryId={editing.categoryId} centre={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); q.reload(); }} />}
    </Page>
  );
}

function NameDialog({ title, label, save, onClose, onDone }: { title: string; label: string; save: (name: string) => Promise<unknown>; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(''), [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setErr(null); try { await save(name); onDone(); } catch (x) { setErr(x as ApiError); setBusy(false); } };
  return <Dialog title={title} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={submit} noValidate>
    {err && err.field !== 'name' && <Msg kind="bad">{err.message}</Msg>}
    <Text label={label} value={name} set={setName} error={err?.field === 'name' ? err.message : undefined} autoFocus maxLength={200} />
    <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri" disabled={busy || !name.trim()}>Save</button></div>
  </form></Dialog>;
}

function CentreDialog({ cc, categoryId, centre, onClose, onDone }: { cc: CostCentres; categoryId: string; centre?: Centre; onClose: () => void; onDone: () => void }) {
  const { base } = useApp();
  const [f, set] = useState({ name: centre?.name ?? '', parentId: centre?.parentId ?? '', active: centre?.active ?? true });
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const cat = cc.categories.find((k) => k.id === categoryId);
  // Not itself, and not anything below it.
  const parents = cc.centres.filter((c) => c.categoryId === categoryId && c.id !== centre?.id && !(centre && isUnder(cc, c.id, centre.id)));
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (centre) await call('PATCH', `${base}/cost-centres/${centre.id}`, { name: f.name, parentId: f.parentId || null, active: f.active });
      else await post(`${base}/cost-centres`, { categoryId, name: f.name, parentId: f.parentId || undefined });
      onDone();
    } catch (x) { setErr(x as ApiError); setBusy(false); }
  };
  return <Dialog title={centre ? `Edit ${centre.name}` : `New centre in ${cat?.name}`} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={submit} noValidate>
    {err && !['name', 'parentId'].includes(err.field ?? '') && <Msg kind="bad">{err.message}</Msg>}
    <Text label="Name" value={f.name} set={(v) => set({ ...f, name: v })} error={err?.field === 'name' ? err.message : undefined} autoFocus maxLength={200} />
    <Select label="Under" value={f.parentId} set={(v) => set({ ...f, parentId: v })} options={[['', `${cat?.name} (top level)`], ...parents.map((c): [string, string] => [c.id, c.name])]} />
    {err?.field === 'parentId' && <Msg kind="bad">{err.message}</Msg>}
    {centre && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => set({ ...f, active: e.target.checked })} /> Active (available for new entries)</label>}
    <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri" disabled={busy || !f.name.trim()}>Save centre</button></div>
  </form></Dialog>;
}

/** Is `id` somewhere below `ancestor`? */
function isUnder(cc: CostCentres, id: string, ancestor: string): boolean {
  for (let at = cc.centres.find((c) => c.id === id)?.parentId ?? null; at; at = cc.centres.find((c) => c.id === at)?.parentId ?? null) if (at === ancestor) return true;
  return false;
}

/** Cost Centre Summary with breakup by ledger, for one category. */
export function CostCentreReport({ range, query }: { range: React.JSX.Element; query: string }) {
  const { base } = useApp();
  const cc = useGet<CostCentres>(`${base}/cost-centres`);
  const [cat, setCat] = useState('');
  const categoryId = cat || cc.data?.categories[0]?.id || '';
  const q = useGet<any>(categoryId && query ? `${base}/reports/cost-centres?categoryId=${categoryId}&${query}` : null);
  return (
    <Page title="Cost centres" lead="What each centre spent and earned in the period, including the centres under it." actions={<a className="btn" href="#/cost-centres">Manage cost centres</a>}>
      <Load q={cc}>{(x) => x.categories.length ? <>
        <div className="grid" style={{ maxWidth: 700 }}><Select label="Category" value={categoryId} set={setCat} options={x.categories.map((k): [string, string] => [k.id, k.name])} /></div>{range}
        <div className="sched"><Load q={q}>{(r) => r.rows.length ? <div className="tw"><table>
          <thead><tr><th>Centre and ledger</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
          <tbody>{r.rows.map((c: any) => [
            <tr key={c.centreId} className={c.depth ? '' : 'sub'}><td style={{ paddingLeft: 18 + c.depth * 16 }}>{c.name}{!c.active && <span className="muted"> (inactive)</span>}</td><td className="num">{fig(c.amount.dr)}</td><td className="num">{fig(c.amount.cr)}</td></tr>,
            ...c.ledgers.map((l: any) => <tr key={c.centreId + l.ledgerId}><td style={{ paddingLeft: 34 + c.depth * 16 }}><a href={'#/ledgers/' + l.ledgerId}>{l.name}</a></td><td className="num" style={{ color: 'var(--ink-2)' }}>{fig(l.amount.dr)}</td><td className="num" style={{ color: 'var(--ink-2)' }}>{fig(l.amount.cr)}</td></tr>),
          ])}</tbody>
          <tfoot><tr><td>Total</td><td className="num"><span>{fig(r.total.dr)}</span></td><td className="num"><span>{fig(r.total.cr)}</span></td></tr></tfoot></table></div> : <Empty text="No centres in this category yet." />}</Load></div>
      </> : <div className="sched"><Empty text="No cost categories yet."><a className="btn pri" href="#/cost-centres">Set up cost centres</a></Empty></div>}</Load>
    </Page>
  );
}
