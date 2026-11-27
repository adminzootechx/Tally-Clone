import { isExport, isSez, STATES, stateTaxName, SupplyType, taxBreakup } from '@bahi/shared';
import { figOr0 } from '../ui';

export const SUPPLY_NAMES: Record<SupplyType, string> = {
  regular: 'Ordinary sale',
  sez_wp: 'To a SEZ, with IGST paid',
  sez_wop: 'To a SEZ, under bond or LUT',
  export_wp: 'Export, with IGST paid',
  export_wop: 'Export, under bond or LUT',
  deemed_export: 'Deemed export',
};

const name = (code?: string | null) => (code ? STATES[code] ?? code : '');

/** In words, why these taxes apply. */
export function routeText(supplier: string | null | undefined, pos: string | null | undefined, type: SupplyType, interState: boolean) {
  const local = `CGST and ${stateTaxName(pos)}`;
  if (type === 'sez_wop' || type === 'export_wop') return `${isExport(type) ? 'Export' : 'SEZ supply'} under bond or LUT: no tax is charged`;
  if (isExport(type)) return 'Export with tax paid: IGST';
  if (isSez(type)) return 'SEZ supply: IGST, even within one state';
  if (!supplier || !pos) return '';
  return interState ? `${name(supplier)} to ${name(pos)}: IGST` : `Within ${name(pos)}: ${local}`;
}

type Rows = ReturnType<typeof taxBreakup>;
/** Tax rate by rate, showing the CGST, SGST or UTGST, or IGST of each. */
export function TaxBreakup({ rows, interState, pos, route }: { rows: Rows; interState: boolean; pos?: string | null; route: string }) {
  const cess = rows.some((r) => Number(r.cess));
  const part = (rate: string, amount: string) => <td className="num"><span className="muted">{rate}% </span>{figOr0(amount)}</td>;
  return (
    <div className="sched">
      <div className="sched-h"><h2>Tax by rate</h2><span>{route}</span></div>
      {rows.length ? <div className="tw"><table>
        <thead><tr><th>GST rate</th><th className="num">Taxable</th>{interState ? <th className="num">IGST</th> : <><th className="num">CGST</th><th className="num">{stateTaxName(pos)}</th></>}{cess && <th className="num">Cess</th>}<th className="num">Total tax</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.gstRate}><td>{r.gstRate}%</td><td className="num">{figOr0(r.taxable)}</td>
          {interState ? part(Number(r.igst) ? r.gstRate : '0', r.igst) : <>{part(r.halfRate, r.cgst)}{part(r.halfRate, r.sgst)}</>}
          {cess && <td className="num">{figOr0(r.cess)}</td>}<td className="num">{figOr0(r.tax)}</td></tr>)}</tbody>
      </table></div> : null}
    </div>
  );
}
