import Decimal from 'decimal.js';
import { isExport, isZeroRated, SupplyType } from './gst';

export interface GstLine {
  hsn: string | null; unit: string | null; qty: string | null; rate: string;
  taxable: string; igst: string; cgst: string; sgst: string; cess: string; itcEligible: boolean;
}
export interface GstDoc {
  kind: 'sales' | 'credit_note' | 'purchase' | 'debit_note'; series: string; number: string; date: string; cancelled: boolean;
  partyGstin: string | null; pos: string; interState: boolean; reverseCharge: boolean; total: string;
  /** Left out means an ordinary sale or purchase. */
  supplyType?: SupplyType;
  /** For a credit note: the invoice it adjusts. */
  original?: { total: string; interState: boolean; date: string } | null;
  lines: GstLine[];
}
export interface SectionRow { section: string; label: string; count: number; taxable: string; igst: string; cgst: string; sgst: string; cess: string }

const HEADS = ['taxable', 'igst', 'cgst', 'sgst', 'cess'] as const;
type Sum = Record<(typeof HEADS)[number], Decimal>;
const zero = (): Sum => ({ taxable: new Decimal(0), igst: new Decimal(0), cgst: new Decimal(0), sgst: new Decimal(0), cess: new Decimal(0) });
const add = (s: Sum, l: Pick<GstLine, (typeof HEADS)[number]>, k = 1) => { for (const h of HEADS) s[h] = s[h].plus(new Decimal(l[h]).times(k)); return s; };
const tax = (s: Sum) => s.igst.plus(s.cgst).plus(s.sgst).plus(s.cess);
/** JSON figures: exact two-decimal strings turned into numbers only at the very end. */
const n = (d: Decimal) => Number(d.toFixed(2));
const idt = (d: string) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
const rateKey = (r: string) => new Decimal(r).toString();
const taxed = (l: GstLine) => new Decimal(l.rate).gt(0);
/** Return period as the portal writes it: November 2026 is 112026. */
export const fp = (month: string) => month.slice(5, 7) + month.slice(0, 4);
/** Inter-state sales to unregistered buyers above this are listed invoice by invoice (B2CL). Notification 12/2024-CT. */
export const b2clLimit = (date: string) => (date >= '2024-08-01' ? '100000' : '250000');

const UQC: Record<string, string> = {
  pcs: 'PCS', pc: 'PCS', piece: 'PCS', pieces: 'PCS', nos: 'NOS', no: 'NOS', number: 'NOS', kg: 'KGS', kgs: 'KGS', g: 'GMS', gm: 'GMS', gms: 'GMS', gram: 'GMS',
  grams: 'GMS', l: 'LTR', ltr: 'LTR', litre: 'LTR', ml: 'MLT', m: 'MTR', mtr: 'MTR', metre: 'MTR', cm: 'CMS', box: 'BOX', set: 'SET', pair: 'PRS', dozen: 'DOZ',
  doz: 'DOZ', bag: 'BAG', bottle: 'BTL', btl: 'BTL', ton: 'TON', tonne: 'TON', mt: 'MTS', sqm: 'SQM', sqft: 'SQF', unit: 'UNT', units: 'UNT', pack: 'PAC', roll: 'ROL',
};
/** Unit Quantity Code for the HSN summary; anything unknown (carat, hour) is OTH. */
export const uqc = (unit: string | null) => UQC[(unit ?? '').trim().toLowerCase()] ?? 'OTH';

const INV_TYPE: Record<SupplyType, string> = { regular: 'R', sez_wp: 'SEWP', sez_wop: 'SEWOP', deemed_export: 'DE', export_wp: 'R', export_wop: 'R' };
function items(lines: GstLine[], inter: boolean, all = false) {
  const m = new Map<string, Sum>();
  for (const l of lines) if (all || taxed(l)) m.set(rateKey(l.rate), add(m.get(rateKey(l.rate)) ?? zero(), l));
  return [...m].sort((a, b) => Number(a[0]) - Number(b[0])).map(([rt, s], i) => ({
    num: i + 1, itm_det: { txval: n(s.taxable), rt: Number(rt), ...(inter ? { iamt: n(s.igst) } : { camt: n(s.cgst), samt: n(s.sgst) }), csamt: n(s.cess) },
  }));
}
/** On a reverse-charge invoice the buyer pays the tax, so it isn't in the total, but it is part of the invoice value. */
const value = (d: GstDoc) => n(d.reverseCharge ? d.lines.reduce((a, l) => a.plus(tax(add(zero(), l))), new Decimal(d.total)) : new Decimal(d.total));
const lastNum = (s: string) => Number(/(\d+)\D*$/.exec(s)?.[1] ?? 0);

/** GSTR-1 for one GSTIN and month, from its sales and credit notes. Credit notes carry positive figures; the summary subtracts them. */
export function gstr1(gstin: string, month: string, docs: GstDoc[]) {
  const out = docs.filter((d) => d.kind === 'sales' || d.kind === 'credit_note').sort((a, b) => a.date.localeCompare(b.date) || lastNum(a.number) - lastNum(b.number));
  const warnings: string[] = [];
  const b2b = new Map<string, object[]>(), cdnr = new Map<string, object[]>(), b2cl = new Map<string, object[]>(), cdnur: object[] = [];
  const exp = new Map<string, object[]>();
  const b2cs = new Map<string, Sum>(), nil = new Map<string, Decimal>(), hsn = new Map<string, Sum & { qty: Decimal }>();
  const sec = new Map<string, { count: number; s: Sum }>();
  const tally = (name: string, k: number, lines: GstLine[]) => {
    const x = sec.get(name) ?? { count: 0, s: zero() };
    x.count++;
    for (const l of lines) add(x.s, l, k);
    sec.set(name, x);
  };
  let noHsn = 0;
  for (const d of out.filter((x) => !x.cancelled)) {
    const cn = d.kind === 'credit_note', k = cn ? -1 : 1, reg = !!d.partyGstin, inter = d.interState;
    const type = d.supplyType ?? 'regular';
    // A zero-rated invoice is reported whole in its own table or against the SEZ buyer, never as nil-rated.
    const zeroRated = isZeroRated(type);
    const rated = zeroRated ? d.lines : d.lines.filter(taxed), free = zeroRated ? [] : d.lines.filter((l) => !taxed(l));
    for (const l of free) {
      const t = `${inter ? 'INTR' : 'INTRA'}${reg ? 'B2B' : 'B2C'}`;
      nil.set(t, (nil.get(t) ?? new Decimal(0)).plus(new Decimal(l.taxable).times(k)));
    }
    if (free.length) tally('nil', k, free);
    for (const l of d.lines) {
      const code = (l.hsn ?? '').trim(), svc = code.startsWith('99');
      if (!code) noHsn++;
      const key = `${reg ? 'b2b' : 'b2c'}|${code}|${svc ? 'NA' : uqc(l.unit)}|${rateKey(l.rate)}`;
      const row = hsn.get(key) ?? { ...zero(), qty: new Decimal(0) };
      add(row, l, k);
      if (!svc && l.qty) row.qty = row.qty.plus(new Decimal(l.qty).times(k));
      hsn.set(key, row);
    }
    if (!rated.length) continue;
    const head = { pos: d.pos, rchrg: d.reverseCharge ? 'Y' : 'N', inv_typ: INV_TYPE[type], itms: items(rated, inter, zeroRated) };
    if (isExport(type)) {
      const with_ = type === 'export_wp' ? 'WPAY' : 'WOPAY';
      if (cn) {
        cdnur.push({ typ: type === 'export_wp' ? 'EXPWP' : 'EXPWOP', ntty: 'C', nt_num: d.number, nt_dt: idt(d.date), val: value(d), itms: items(rated, true, true) });
        tally('cdnur', k, rated);
      } else {
        exp.set(with_, [...(exp.get(with_) ?? []), { inum: d.number, idt: idt(d.date), val: value(d), itms: items(rated, true, true).map(({ itm_det: x }) => ({ rt: x.rt, txval: x.txval, iamt: 'iamt' in x ? x.iamt : 0, csamt: x.csamt })) }]);
        tally('exp', k, rated);
      }
    } else if (reg && !cn) {
      b2b.set(d.partyGstin!, [...(b2b.get(d.partyGstin!) ?? []), { inum: d.number, idt: idt(d.date), val: value(d), ...head }]);
      tally('b2b', k, rated);
    } else if (reg) {
      cdnr.set(d.partyGstin!, [...(cdnr.get(d.partyGstin!) ?? []), { ntty: 'C', nt_num: d.number, nt_dt: idt(d.date), val: value(d), ...head }]);
      tally('cdnr', k, rated);
    } else if (!cn && inter && new Decimal(d.total).gt(b2clLimit(d.date))) {
      b2cl.set(d.pos, [...(b2cl.get(d.pos) ?? []), { inum: d.number, idt: idt(d.date), val: value(d), itms: items(rated, true) }]);
      tally('b2cl', k, rated);
    } else if (cn && d.original?.interState && new Decimal(d.original.total).gt(b2clLimit(d.original.date))) {
      cdnur.push({ typ: 'B2CL', ntty: 'C', nt_num: d.number, nt_dt: idt(d.date), val: value(d), pos: d.pos, itms: items(rated, true) });
      tally('cdnur', k, rated);
    } else {
      // Small sales to unregistered buyers are reported as totals by state and rate; their credit notes come off those totals.
      for (const l of rated) {
        const key = `${inter ? 'INTER' : 'INTRA'}|${d.pos}|${rateKey(l.rate)}`;
        b2cs.set(key, add(b2cs.get(key) ?? zero(), l, k));
      }
      tally('b2cs', k, rated);
    }
  }
  if (noHsn) warnings.push(`${noHsn} line${noHsn > 1 ? 's have' : ' has'} no HSN or SAC code. The portal needs one on every line.`);
  for (const [key, r] of b2cs) if (r.taxable.isNegative()) warnings.push(`Credit notes are more than sales in B2CS for ${key.replace(/\|/g, ', ')}%. The portal may refuse a negative figure.`);

  const json: Record<string, unknown> = { gstin, fp: fp(month), version: 'GST3.2.4', hash: 'hash' };
  if (b2b.size) json.b2b = [...b2b].map(([ctin, inv]) => ({ ctin, inv }));
  if (b2cl.size) json.b2cl = [...b2cl].map(([pos, inv]) => ({ pos, inv }));
  if (b2cs.size) json.b2cs = [...b2cs].map(([key, s]) => {
    const [ty, pos, rt] = key.split('|');
    return { sply_ty: ty, pos, typ: 'OE', rt: Number(rt), txval: n(s.taxable), ...(ty === 'INTER' ? { iamt: n(s.igst) } : { camt: n(s.cgst), samt: n(s.sgst) }), csamt: n(s.cess) };
  });
  if (cdnr.size) json.cdnr = [...cdnr].map(([ctin, nt]) => ({ ctin, nt }));
  if (cdnur.length) json.cdnur = cdnur;
  if (exp.size) json.exp = [...exp].sort((a, b) => b[0].localeCompare(a[0])).map(([exp_typ, inv]) => ({ exp_typ, inv }));
  if (nil.size) json.nil = { inv: [...nil].map(([sply_ty, v]) => ({ sply_ty, nil_amt: n(v), expt_amt: 0, ngsup_amt: 0 })) };
  const hsnRows = (which: string) => [...hsn].filter(([k]) => which === 'all' || k.startsWith(which + '|')).map(([key, r], i) => {
    const [, code, u, rt] = key.split('|');
    if (r.taxable.isNegative()) warnings.push(`HSN ${code || '(none)'} at ${rt}% is negative this month. The portal refuses negative HSN figures.`);
    return { num: i + 1, hsn_sc: code, uqc: u, qty: n(r.qty), rt: Number(rt), txval: n(r.taxable), iamt: n(r.igst), camt: n(r.cgst), samt: n(r.sgst), csamt: n(r.cess) };
  });
  if (hsn.size) {
    // Table 12 has been split into sales to registered and unregistered buyers since May 2025.
    if (month >= '2025-05') {
      const h: Record<string, unknown> = {}, b = hsnRows('b2b'), c = hsnRows('b2c');
      if (b.length) h.hsn_b2b = b;
      if (c.length) h.hsn_b2c = c;
      json.hsn = h;
    } else {
      const merged = new Map<string, Sum & { qty: Decimal }>();
      for (const [key, r] of hsn) {
        const k2 = 'all|' + key.split('|').slice(1).join('|'), m = merged.get(k2) ?? { ...zero(), qty: new Decimal(0) };
        add(m, { taxable: r.taxable.toString(), igst: r.igst.toString(), cgst: r.cgst.toString(), sgst: r.sgst.toString(), cess: r.cess.toString() });
        m.qty = m.qty.plus(r.qty);
        merged.set(k2, m);
      }
      hsn.clear();
      for (const [k2, m] of merged) hsn.set(k2, m);
      json.hsn = { data: hsnRows('all') };
    }
  }
  if (out.length) {
    const groups = new Map<number, Map<string, GstDoc[]>>();
    for (const d of out) {
      const t = d.kind === 'credit_note' ? 5 : 1, g = groups.get(t) ?? new Map<string, GstDoc[]>();
      g.set(d.series, [...(g.get(d.series) ?? []), d]);
      groups.set(t, g);
    }
    json.doc_issue = {
      doc_det: [...groups].sort((a, b) => a[0] - b[0]).map(([doc_num, g]) => ({
        doc_num,
        docs: [...g.values()].map((ds, i) => {
          const s = [...ds].sort((a, b) => lastNum(a.number) - lastNum(b.number)), cancel = s.filter((d) => d.cancelled).length;
          return { num: i + 1, from: s[0].number, to: s[s.length - 1].number, totnum: s.length, cancel, net_issue: s.length - cancel };
        }),
      })),
    };
  }
  const LABEL: Record<string, string> = {
    b2b: '4A  Sales to registered buyers', b2cl: '5  Large inter-state sales to unregistered buyers', b2cs: '7  Other sales to unregistered buyers',
    exp: '6A  Exports', cdnr: '9B  Credit notes to registered buyers', cdnur: '9B  Credit notes on exports and large inter-state sales', nil: '8  Nil-rated sales',
  };
  const summary: SectionRow[] = Object.keys(LABEL).filter((k) => sec.has(k)).map((k) => {
    const { count, s } = sec.get(k)!;
    return { section: k, label: LABEL[k], count, taxable: s.taxable.toFixed(2), igst: s.igst.toFixed(2), cgst: s.cgst.toFixed(2), sgst: s.sgst.toFixed(2), cess: s.cess.toFixed(2) };
  });
  return { json, summary, warnings, documents: { issued: out.length, cancelled: out.filter((d) => d.cancelled).length } };
}

/**
 * GSTR-3B for one GSTIN and month, from all four kinds of invoice. Notes are netted. Credit blocked under section 17(5)
 * is shown in 4A and reversed in 4B(1), so net credit (4C) equals the credit posted to the input ledgers.
 */
export function gstr3b(gstin: string, month: string, docs: GstDoc[]) {
  const osup = zero(), zeroOut = zero(), nilOut = zero(), rcmIn = zero(), oth = zero(), rul = zero(), rcmOut = zero();
  const unreg = new Map<string, Sum>(), exempt = { inter: new Decimal(0), intra: new Decimal(0) };
  for (const d of docs.filter((x) => !x.cancelled)) {
    const k = d.kind === 'credit_note' || d.kind === 'debit_note' ? -1 : 1, outward = d.kind === 'sales' || d.kind === 'credit_note';
    for (const l of d.lines) {
      if (outward) {
        if (isZeroRated(d.supplyType ?? 'regular')) add(zeroOut, l, k);
        else if (d.reverseCharge) add(rcmOut, l, k);
        else if (!taxed(l)) add(nilOut, l, k);
        else {
          add(osup, l, k);
          if (!d.partyGstin && d.interState) unreg.set(d.pos, add(unreg.get(d.pos) ?? zero(), l, k));
        }
        continue;
      }
      if (d.reverseCharge) add(rcmIn, l, k);
      else if (!taxed(l)) exempt[d.interState ? 'inter' : 'intra'] = exempt[d.interState ? 'inter' : 'intra'].plus(new Decimal(l.taxable).times(k));
      else add(oth, l, k);
      if (!l.itcEligible) add(rul, l, k);
    }
  }
  const avl = add(add(zero(), toStr(rcmIn)), toStr(oth));
  const net = add(add(zero(), toStr(avl)), toStr(rul), -1);
  const h = (s: Sum) => ({ txval: n(s.taxable), iamt: n(s.igst), camt: n(s.cgst), samt: n(s.sgst), csamt: n(s.cess) });
  const itc = (ty: string, s: Sum) => ({ ty, iamt: n(s.igst), camt: n(s.cgst), samt: n(s.sgst), csamt: n(s.cess) });
  const json = {
    gstin, ret_period: fp(month),
    sup_details: { osup_det: h(osup), osup_zero: { txval: n(zeroOut.taxable), iamt: n(zeroOut.igst), csamt: n(zeroOut.cess) }, osup_nil_exmp: { txval: n(nilOut.taxable) }, isup_rev: h(rcmIn), osup_nongst: { txval: 0 } },
    inter_sup: { unreg_details: [...unreg].sort((a, b) => a[0].localeCompare(b[0])).map(([pos, s]) => ({ pos, txval: n(s.taxable), iamt: n(s.igst) })), comp_details: [], uin_details: [] },
    itc_elg: {
      itc_avl: [itc('IMPG', zero()), itc('IMPS', zero()), itc('ISRC', rcmIn), itc('ISD', zero()), itc('OTH', oth)],
      itc_rev: [itc('RUL', rul), itc('OTH', zero())],
      itc_net: { iamt: n(net.igst), camt: n(net.cgst), samt: n(net.sgst), csamt: n(net.cess) },
      itc_inelg: [itc('RUL', zero()), itc('OTH', zero())],
    },
    inward_sup: { isup_details: [{ ty: 'GST', inter: n(exempt.inter), intra: n(exempt.intra) }, { ty: 'NONGST', inter: 0, intra: 0 }] },
  };
  const row = (section: string, label: string, s: Sum): SectionRow =>
    ({ section, label, count: 0, taxable: s.taxable.toFixed(2), igst: s.igst.toFixed(2), cgst: s.cgst.toFixed(2), sgst: s.sgst.toFixed(2), cess: s.cess.toFixed(2) });
  const ex = zero();
  ex.taxable = exempt.inter.plus(exempt.intra);
  const summary = [
    row('3.1a', '3.1(a)  Taxable sales', osup), row('3.1b', '3.1(b)  Exports and SEZ sales (zero-rated)', zeroOut), row('3.1c', '3.1(c)  Nil-rated sales', nilOut), row('3.1d', '3.1(d)  Purchases under reverse charge', rcmIn),
    row('4A3', '4A(3)  Credit on reverse-charge purchases', rcmIn), row('4A5', '4A(5)  All other credit', oth),
    row('4B1', '4B(1)  Blocked credit reversed', rul), row('4C', '4C  Net credit available', net), row('5', '5  Nil-rated and exempt purchases', ex),
  ];
  const warnings: string[] = [];
  if (!tax(rcmOut).isZero() || !rcmOut.taxable.isZero()) warnings.push(`Sales where the buyer pays the tax (reverse charge), ${rcmOut.taxable.toFixed(2)} taxable, are left out of this return. Check with your CA where to show them.`);
  for (const r of summary) if (HEADS.some((k) => r[k].startsWith('-'))) warnings.push(`${r.label.replace(/\s+/g, ' ')} is negative because notes are more than invoices. The portal doesn't accept negative figures here.`);
  return { json, summary, warnings, payable: { igst: osup.igst.plus(zeroOut.igst).plus(rcmIn.igst).toFixed(2), cgst: osup.cgst.plus(zeroOut.cgst).plus(rcmIn.cgst).toFixed(2), sgst: osup.sgst.plus(zeroOut.sgst).plus(rcmIn.sgst).toFixed(2), cess: osup.cess.plus(zeroOut.cess).plus(rcmIn.cess).toFixed(2) } };
}
const toStr = (s: Sum) => Object.fromEntries(HEADS.map((h) => [h, s[h].toString()])) as Record<(typeof HEADS)[number], string>;
