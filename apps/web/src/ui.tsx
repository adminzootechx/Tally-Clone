import { formatINR } from '@bahi/shared';
import { AlertTriangle, Check, CircleAlert } from 'lucide-react';
import { createContext, KeyboardEvent, ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Company, Group, Item, Ledger, Me, Reg, VType } from './api';

// ---------- app context ----------
export interface AppCtx {
  me: Me; co: Company; base: string; can: (p: string) => boolean; go: (hash: string) => void;
  ledgers: Ledger[]; groups: Group[]; items: Item[]; regs: Reg[]; types: VType[]; company: any;
  reloadMasters: () => void; groupOf: (l: Ledger) => Group | undefined;
}
export const App = createContext<AppCtx>(null as never);
export const useApp = () => useContext(App);

// ---------- figures ----------
export const inr = (v: string | undefined) => (v === undefined ? '' : formatINR(v));
/** Table figure: two decimals, no rupee sign, blank for nothing. */
export const fig = (v: string | undefined) => (!v || Number(v) === 0 ? '' : formatINR(v).replace('₹', ''));
export const figOr0 = (v: string | undefined) => formatINR(v || '0').replace('₹', '');
export const drcr = (b: { dr: string; cr: string }) => (Number(b.cr) ? `Cr ${inr(b.cr)}` : `Dr ${inr(b.dr || '0')}`);
/** Trims trailing zeros of a quantity string without going through a float. */
export const qty = (q: string | null | undefined) => (!q ? '' : q.includes('.') ? q.replace(/\.?0+$/, '') : q);
/** A rate: grouped the Indian way, with as many decimals as it was entered with. */
export const rate = (v: string | null | undefined) => {
  const [i, f] = qty(v).split('.');
  return i ? formatINR(i).replace('₹', '').slice(0, -3) + (f ? '.' + f.padEnd(2, '0') : '') : '';
};
export const Tick = ({ label }: { label: string }) => <Check className="tick" size={16} strokeWidth={2.8} role="img" aria-label={label} />;

// ---------- feedback ----------
export function Msg({ kind, children }: { kind: 'bad' | 'warn' | 'good'; children: ReactNode }) {
  const I = kind === 'good' ? Check : kind === 'warn' ? AlertTriangle : CircleAlert;
  return <div className={`msg ${kind}`} role={kind === 'bad' ? 'alert' : 'status'}><I size={18} aria-hidden /><div>{children}</div></div>;
}
export const Skeleton = () => <div className="skel" role="status" aria-label="Loading"><i /><i /><i /></div>;
export function Load<T>({ q, children }: { q: { data?: T; error?: string; reload: () => void }; children: (d: T) => ReactNode }) {
  if (q.error) return <div style={{ padding: 18 }}><Msg kind="bad">{q.error} <button className="btn plain" onClick={q.reload}>Try again</button></Msg></div>;
  if (q.data === undefined) return <Skeleton />;
  return <>{children(q.data)}</>;
}
export const More = ({ q }: { q: { hasMore: boolean; busy: boolean; more: () => void } }) =>
  (q.hasMore ? <div className="bar" style={{ justifyContent: 'center' }}><button type="button" className="btn" disabled={q.busy} onClick={q.more}>{q.busy ? 'Loading…' : 'Show older'}</button></div> : null);
export const Empty = ({ text, children }: { text: string; children?: ReactNode }) => <div className="empty"><p>{text}</p>{children}</div>;

// ---------- layout ----------
export function Page({ title, lead, actions, children }: { title: string; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  useEffect(() => { document.title = `${title} · FileIt`; }, [title]);
  return (
    <>
      <div className="head"><div><h1 tabIndex={-1}>{title}</h1>{lead && <p className="lead">{lead}</p>}</div>{actions && <div className="row">{actions}</div>}</div>
      {children}
    </>
  );
}
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: (id: string, describedBy?: string) => ReactNode }) {
  const id = useId();
  const d = error || hint ? id + 'd' : undefined;
  return (
    <div className="field"><label htmlFor={id}>{label}</label>{children(id, d)}
      {error ? <span id={d} className="err">{error}</span> : hint && <span id={d} className="hint">{hint}</span>}</div>
  );
}
export const Text = ({ label, value, set, hint, error, type = 'text', ...rest }: {
  label: string; value: string; set: (v: string) => void; hint?: ReactNode; error?: string; type?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) => (
  <Field label={label} hint={hint} error={error}>{(id, d) => (
    <input id={id} className={`in ${rest.inputMode === 'decimal' ? 'num' : ''}`} type={type} value={value} aria-invalid={!!error} aria-describedby={d} onChange={(e) => set(e.target.value)} {...rest} />
  )}</Field>
);
export const Area = ({ label, value, set, hint, error, ...rest }: {
  label: string; value: string; set: (v: string) => void; hint?: ReactNode; error?: string;
} & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>) => (
  <Field label={label} hint={hint} error={error}>{(id, d) => (
    <textarea id={id} className="in" rows={3} value={value} aria-invalid={!!error} aria-describedby={d} onChange={(e) => set(e.target.value)} {...rest} />
  )}</Field>
);
export const Select = ({ label, value, set, options, hint }: { label: string; value: string; set: (v: string) => void; options: [string, string][]; hint?: ReactNode }) => (
  <Field label={label} hint={hint}>{(id, d) => (
    <select id={id} className="in" value={value} aria-describedby={d} onChange={(e) => set(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
  )}</Field>
);

// ---------- combobox ----------
export interface Opt { id: string; label: string; note?: string }
export function Combo({ id, label, value, options, onPick, placeholder, invalid, onCreate, autoFocus }: {
  id?: string; label?: string; value: string; options: Opt[]; onPick: (id: string) => void; placeholder?: string; invalid?: boolean;
  onCreate?: (text: string) => void; autoFocus?: boolean;
}) {
  const own = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const [box, setBox] = useState<React.CSSProperties>({});
  const picked = options.find((o) => o.id === value);
  const hits = useMemo(() => {
    const t = text.trim().toLowerCase();
    if (!t) return options.slice(0, 60);
    const starts = options.filter((o) => o.label.toLowerCase().startsWith(t));
    return [...starts, ...options.filter((o) => !starts.includes(o) && o.label.toLowerCase().includes(t))].slice(0, 60);
  }, [text, options]);
  const create = onCreate && text.trim() ? 1 : 0;
  const show = () => {
    const r = input.current!.getBoundingClientRect();
    const below = innerHeight - r.bottom;
    setBox({ left: r.left, width: Math.min(Math.max(r.width, 280), innerWidth - r.left - 12), ...(below < 240 && r.top > below ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
    setText(''); setAt(0); setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!(e.target instanceof Element && e.target.closest('.cb'))) setOpen(false); };
    addEventListener('scroll', close, true);
    addEventListener('resize', close);
    return () => { removeEventListener('scroll', close, true); removeEventListener('resize', close); };
  }, [open]);
  useEffect(() => { document.getElementById(`${own}-${at}`)?.scrollIntoView({ block: 'nearest' }); }, [at, own]);
  const choose = (i: number) => {
    setOpen(false);
    if (i < hits.length) onPick(hits[i].id); else onCreate?.(text.trim());
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) show(); else setAt((x) => Math.min(x + 1, hits.length + create - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((x) => Math.max(x - 1, 0)); }
    else if (e.key === 'Enter' && open && hits.length + create) { e.preventDefault(); choose(at); setTimeout(() => nextField(input.current!)); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === 'Tab') setOpen(false);
    else if (e.altKey && e.key.toLowerCase() === 'c' && onCreate) { e.preventDefault(); setOpen(false); onCreate(text.trim()); }
  };
  return (
    <div className="cb">
      <input ref={input} id={id ?? own} className="in" role="combobox" aria-expanded={open} aria-controls={own + 'l'} aria-autocomplete="list" aria-label={label}
        aria-activedescendant={open ? `${own}-${at}` : undefined} aria-invalid={invalid} autoComplete="off" autoFocus={autoFocus}
        placeholder={placeholder ?? 'Type to search'} value={open ? text : picked?.label ?? ''} onFocus={show} onClick={() => !open && show()}
        onChange={(e) => { if (!open) show(); setText(e.target.value); setAt(0); }} onBlur={() => setTimeout(() => setOpen(false), 150)} onKeyDown={key} />
      {open && (
        <ul id={own + 'l'} role="listbox" style={box} onMouseDown={(e) => e.preventDefault()}>
          {hits.map((o, i) => (
            <li key={o.id} id={`${own}-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onClick={() => choose(i)}><span>{o.label}</span>{o.note && <small>{o.note}</small>}</li>
          ))}
          {create === 1 && <li id={`${own}-${hits.length}`} role="option" aria-selected={at === hits.length} onMouseEnter={() => setAt(hits.length)} onClick={() => choose(hits.length)}><span>Create “{text.trim()}”</span><small>Alt C</small></li>}
          {!hits.length && !create && <li role="option" aria-selected={false} aria-disabled>Nothing matches.</li>}
        </ul>
      )}
    </div>
  );
}
export function useLedgerOpts(filter?: (l: Ledger, g: Group | undefined) => boolean): Opt[] {
  const { ledgers, groupOf } = useApp();
  return useMemo(() => ledgers.filter((l) => l.active && (!filter || filter(l, groupOf(l))))
    .map((l) => ({ id: l.id, label: l.name, note: drcr(l.balance) })), [ledgers, groupOf, filter]);
}

// ---------- keyboard ----------
const FOCUSABLE = 'input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea, button[data-next]:not([disabled])';
export function nextField(from: HTMLElement) {
  const form = from.closest('form');
  if (!form) return;
  const all = [...form.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => e.offsetParent);
  all[all.indexOf(from) + 1]?.focus();
}
/** Enter moves to the next field, Ctrl+Enter or Ctrl+S saves. */
export const entryKeys = (save: () => void) => (e: KeyboardEvent<HTMLFormElement>) => {
  if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) { e.preventDefault(); save(); return; }
  const t = e.target as HTMLElement;
  if (e.key === 'Enter' && !e.defaultPrevented && (t instanceof HTMLInputElement || t instanceof HTMLSelectElement)) { e.preventDefault(); nextField(t); }
};

// ---------- dialog ----------
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onCancel={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dlg"><h2>{title}</h2>{children}</div>
    </dialog>
  );
}
