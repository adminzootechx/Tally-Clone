import { amountInWords, formatINR, hsnSummary, STATES } from '@bahi/shared';
import { figOr0, qty, rate, useApp } from '../ui';
import { nice } from '../api';

const TITLE: Record<string, string> = { credit_note: 'Credit note', debit_note: 'Debit note' };
const state = (code?: string | null) => (code ? `${STATES[code] ?? code} (${code})` : '');
const taxed = (v: any) => [v.cgst, v.sgst, v.igst, v.cess].some((x) => Number(x));

function Who({ label, p, contact }: { label: string; p: any; contact?: boolean }) {
  return (
    <div><div className="paper-lbl">{label}</div><strong>{p.name}</strong>
      {p.address && <div className="paper-lines">{p.address}</div>}
      <div>{p.gstin ? `GSTIN ${p.gstin}` : 'GSTIN: not registered'}</div>
      {p.stateCode && <div>State: {state(p.stateCode)}</div>}
      {contact && (p.phone || p.email) && <div>{[p.phone, p.email].filter(Boolean).join(' · ')}</div>}</div>
  );
}

/** The document that goes to the other party. Only printing shows it; it never carries ledger entries. */
export function Paper({ v }: { v: any }) {
  const { company, regs } = useApp();
  const reg = regs.find((r) => r.id === v.gstRegistrationId);
  // Invoices made before details were saved with them show what is on record now.
  const from = v.print?.company ?? { name: company.name, gstin: reg?.gstin, stateCode: reg?.stateCode };
  const to = v.print?.party ?? { name: v.party, gstin: v.partyGstin };
  const cols: [string, string][] = v.interState ? [['IGST', 'igst']] : [['CGST', 'cgst'], ['SGST / UTGST', 'sgst']];
  if (Number(v.cess)) cols.push(['Cess', 'cess']);
  const hasDiscount = v.lines.some((l: any) => Number(l.discount));
  return (
    <article className="paper">
      <header><h1>{TITLE[v.type] ?? (taxed(v) ? 'Tax invoice' : 'Invoice')}{v.status === 'cancelled' && <span className="stamp">CANCELLED</span>}</h1></header>
      <div className="paper-two">
        <Who label="From" p={from} contact />
        <dl>
          <dt>Number</dt><dd>{v.number}</dd><dt>Date</dt><dd>{nice(v.date)}</dd>
          {v.against && <><dt>Against invoice</dt><dd>{v.against.number}, {nice(v.against.date)}</dd></>}
          {v.placeOfSupply && <><dt>Place of supply</dt><dd>{state(v.placeOfSupply)}</dd></>}
          <dt>Tax on reverse charge</dt><dd>{v.reverseCharge ? 'Yes' : 'No'}</dd>
        </dl>
      </div>
      <Who label={v.type === 'debit_note' ? 'To' : 'Bill to'} p={to} />
      <table>
        <thead><tr><th>No.</th><th>Description</th><th>HSN / SAC</th><th className="num">Quantity</th><th className="num">Rate</th>{hasDiscount && <th className="num">Discount</th>}<th className="num">GST %</th><th className="num">Taxable value</th></tr></thead>
        <tbody>{v.lines.map((l: any, i: number) => <tr key={i}><td>{i + 1}</td><td>{l.description}</td><td>{l.hsn}</td><td className="num">{qty(l.qty)} {l.qty && l.unit}</td><td className="num">{rate(l.rate)}</td>{hasDiscount && <td className="num">{figOr0(l.discount)}</td>}<td className="num">{qty(l.gstRate)}</td><td className="num">{figOr0(l.taxable)}</td></tr>)}</tbody>
      </table>
      {taxed(v) && <table>
        <thead><tr><th>HSN / SAC</th><th className="num">GST %</th><th className="num">Taxable value</th>{cols.map(([t]) => <th key={t} className="num">{t}</th>)}</tr></thead>
        <tbody>{hsnSummary(v.lines).map((r: any) => <tr key={r.hsn + r.gstRate}><td>{r.hsn || '-'}</td><td className="num">{r.gstRate}</td><td className="num">{figOr0(r.taxable)}</td>{cols.map(([t, k]) => <td key={t} className="num">{figOr0(r[k])}</td>)}</tr>)}</tbody>
      </table>}
      <div className="paper-two paper-keep">
        <div><div className="paper-lbl">Amount in words</div><div>{amountInWords(v.total)}</div></div>
        <dl className="paper-sum">
          <dt>Taxable value</dt><dd>{formatINR(v.taxable)}</dd>
          {cols.map(([t, k]) => <Row key={k} t={v.reverseCharge ? `${t} (reverse charge)` : t} x={v[k]} />)}
          {!!Number(v.roundOff) && <Row t="Round off" x={v.roundOff} />}
          <dt className="paper-total">Total</dt><dd className="paper-total">{formatINR(v.total)}</dd>
        </dl>
      </div>
      {v.reverseCharge && <p>The recipient pays this tax under reverse charge. It isn't included in the total.</p>}
      {v.narration && <p>{v.narration}</p>}
      <div className="paper-two paper-keep">
        <div>
          {v.type === 'sales' && v.print?.bankDetails && <><div className="paper-lbl">Pay to</div><div className="paper-lines">{v.print.bankDetails}</div></>}
          {v.print?.terms && v.type === 'sales' && <><div className="paper-lbl">Terms</div><div className="paper-lines">{v.print.terms}</div></>}
        </div>
        <div className="paper-sign"><div>For {from.name}</div><div>Authorised signatory</div></div>
      </div>
    </article>
  );
}
const Row = ({ t, x }: { t: string; x: string }) => <><dt>{t}</dt><dd>{formatINR(x)}</dd></>;
