import { Paperclip, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { call, download, upload, useGet } from '../api';
import { Load, Msg, useApp } from '../ui';

const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Supporting files of a voucher or draft: the supplier's bill, payment proof, a quotation, a receipt. */
export function Attachments({ entity, id, canAdd }: { entity: 'voucher' | 'voucher_draft'; id: string; canAdd: boolean }) {
  const { base, can, me } = useApp();
  const q = useGet<any[]>(`${base}/attachments?entity=${entity}&entityId=${id}`);
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const add = async (files: FileList | null) => {
    setErr(''); setBusy(true);
    for (const f of Array.from(files ?? [])) {
      try { await upload(`${base}/attachments?entity=${entity}&entityId=${id}&name=${encodeURIComponent(f.name)}`, f); }
      catch (e) { setErr(`${f.name}: ${(e as Error).message}`); }
    }
    setBusy(false); if (input.current) input.current.value = ''; q.reload();
  };
  const remove = async (a: any) => { try { await call('DELETE', `${base}/attachments/${a.id}`); q.reload(); } catch (e) { setErr((e as Error).message); } };
  return (
    <section className="sched" aria-labelledby={'att-' + id}>
      <div className="sched-h"><h2 id={'att-' + id}>Attachments</h2>
        {canAdd && <><input ref={input} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => add(e.target.files)} />
          <button className="btn" disabled={busy} onClick={() => input.current?.click()}><Paperclip size={17} aria-hidden /> {busy ? 'Attaching…' : 'Attach a file'}</button></>}</div>
      {err && <div style={{ padding: '0 18px' }}><Msg kind="bad">{err}</Msg></div>}
      <Load q={q}>{(xs) => xs.length ? <div className="tw"><table><tbody>{xs.map((a) => <tr key={a.id}>
        <td><button className="btn plain" onClick={() => download(`${base}/attachments/${a.id}/file`, a.name).catch((e) => setErr(e.message))}>{a.name}</button></td>
        <td className="muted">{size(a.size)}</td>
        <td className="num">{(can('voucher.alter_any') || a.createdBy === me.id) && <button className="btn plain icon" aria-label={`Remove ${a.name}`} onClick={() => remove(a)}><Trash2 size={16} /></button>}</td>
      </tr>)}</tbody></table></div> : <p className="hint" style={{ padding: '0 18px 14px' }}>PDF or photo of the bill, payment proof or receipt, up to 10 MB each.</p>}</Load>
    </section>
  );
}
