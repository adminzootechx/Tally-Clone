import Decimal from 'decimal.js';
import { computeInvoice, GstDoc, gstr1, gstr3b } from '../src';
import { rng } from './rng';

const REG = '27AADCS7712M1ZB';
/** A document whose lines come from the invoice calculator, as they do in the app. */
function doc(o: Partial<GstDoc> & { kind: GstDoc['kind']; number: string; lines: { amount: string; rate: string; hsn?: string; unit?: string; qty?: string; itc?: boolean }[] }): GstDoc {
  const interState = o.interState ?? false;
  const c = computeInvoice({ interState, reverseCharge: o.reverseCharge, lines: o.lines.map((l) => ({ amount: l.amount, gstRate: l.rate })) });
  return {
    series: 'S', date: '2026-11-10', cancelled: false, partyGstin: null, pos: '24', reverseCharge: false, ...o, interState, total: c.totals.grandTotal,
    lines: c.lines.map((x, i) => ({ hsn: o.lines[i].hsn ?? '7113', unit: o.lines[i].unit ?? 'pcs', qty: o.lines[i].qty ?? '1', rate: o.lines[i].rate, taxable: x.taxable, igst: x.igst, cgst: x.cgst, sgst: x.sgst, cess: x.cess, itcEligible: o.lines[i].itc ?? true })),
  };
}

describe('gstr1', () => {
  const big = doc({ kind: 'sales', number: 'SL/0003', interState: true, pos: '29', lines: [{ amount: '100000.01', rate: '3' }] });
  const docs = [
    doc({ kind: 'sales', number: 'SL/0001', partyGstin: REG, interState: true, pos: '27', lines: [{ amount: '1000', rate: '3' }, { amount: '500', rate: '3' }, { amount: '200', rate: '18', hsn: '9983', unit: 'hour' }, { amount: '50', rate: '0' }] }),
    doc({ kind: 'sales', number: 'SL/0002', interState: true, pos: '29', lines: [{ amount: '100000', rate: '3' }] }),
    big,
    doc({ kind: 'sales', number: 'SL/0004', lines: [{ amount: '1000', rate: '3', qty: '2.5', unit: 'g' }] }),
    doc({ kind: 'sales', number: 'SL/0005', cancelled: true, lines: [{ amount: '999', rate: '3' }] }),
    doc({ kind: 'credit_note', number: 'CN/0001', partyGstin: REG, interState: true, pos: '27', lines: [{ amount: '100', rate: '3' }] }),
    doc({ kind: 'credit_note', number: 'CN/0002', interState: true, pos: '29', original: { total: big.total, interState: true, date: big.date }, lines: [{ amount: '10', rate: '3' }] }),
    doc({ kind: 'credit_note', number: 'CN/0003', lines: [{ amount: '100', rate: '3', qty: '0.5', unit: 'g' }] }),
    doc({ kind: 'purchase', number: 'PU/0001', lines: [{ amount: '5000', rate: '18' }] }),
  ];
  const r = gstr1('24AAACS1234K1ZN', '2026-11', docs);
  const j = r.json as any;
  it('sales to registered buyers, item by rate, with invoice value', () => {
    expect(j.b2b).toEqual([{ ctin: REG, inv: [{ inum: 'SL/0001', idt: '10-11-2026', val: 1831, pos: '27', rchrg: 'N', inv_typ: 'R', itms: [
      { num: 1, itm_det: { txval: 1500, rt: 3, iamt: 45, csamt: 0 } }, { num: 2, itm_det: { txval: 200, rt: 18, iamt: 36, csamt: 0 } }] }] }]);
  });
  it('B2CL is strictly above ₹1 lakh of invoice value', () => {
    expect(j.b2cl).toEqual([{ pos: '29', inv: [
      { inum: 'SL/0002', idt: '10-11-2026', val: 103000, itms: [{ num: 1, itm_det: { txval: 100000, rt: 3, iamt: 3000, csamt: 0 } }] },
      { inum: 'SL/0003', idt: '10-11-2026', val: 103000.01, itms: [{ num: 1, itm_det: { txval: 100000.01, rt: 3, iamt: 3000, csamt: 0 } }] },
    ] }]);
  });
  it('small sales are totals by state and rate, net of their credit notes', () => {
    expect(j.b2cs).toEqual([{ sply_ty: 'INTRA', pos: '24', typ: 'OE', rt: 3, txval: 900, camt: 13.5, samt: 13.5, csamt: 0 }]);
  });
  it('credit notes: registered in CDNR, large inter-state in CDNUR', () => {
    expect(j.cdnr[0].nt[0]).toEqual({ ntty: 'C', nt_num: 'CN/0001', nt_dt: '10-11-2026', val: 103, pos: '27', rchrg: 'N', inv_typ: 'R', itms: [{ num: 1, itm_det: { txval: 100, rt: 3, iamt: 3, csamt: 0 } }] });
    expect(j.cdnur).toEqual([{ typ: 'B2CL', ntty: 'C', nt_num: 'CN/0002', nt_dt: '10-11-2026', val: 10.3, pos: '29', itms: [{ num: 1, itm_det: { txval: 10, rt: 3, iamt: 0.3, csamt: 0 } }] }]);
  });
  it('nil-rated lines go to table 8; HSN split by buyer; services carry no quantity', () => {
    expect(j.nil).toEqual({ inv: [{ sply_ty: 'INTRB2B', nil_amt: 50, expt_amt: 0, ngsup_amt: 0 }] });
    expect(j.hsn.hsn_b2b).toEqual([
      { num: 1, hsn_sc: '7113', uqc: 'PCS', qty: 1, rt: 3, txval: 1400, iamt: 42, camt: 0, samt: 0, csamt: 0 },
      { num: 2, hsn_sc: '9983', uqc: 'NA', qty: 0, rt: 18, txval: 200, iamt: 36, camt: 0, samt: 0, csamt: 0 },
      { num: 3, hsn_sc: '7113', uqc: 'PCS', qty: 1, rt: 0, txval: 50, iamt: 0, camt: 0, samt: 0, csamt: 0 },
    ]);
    expect(j.hsn.hsn_b2c.find((h: any) => h.uqc === 'GMS')).toEqual({ num: 2, hsn_sc: '7113', uqc: 'GMS', qty: 2, rt: 3, txval: 900, iamt: 0, camt: 13.5, samt: 13.5, csamt: 0 });
  });
  it('documents issued count the cancelled one; purchases are not in GSTR-1', () => {
    expect(j.doc_issue.doc_det).toEqual([
      { doc_num: 1, docs: [{ num: 1, from: 'SL/0001', to: 'SL/0005', totnum: 5, cancel: 1, net_issue: 4 }] },
      { doc_num: 5, docs: [{ num: 1, from: 'CN/0001', to: 'CN/0003', totnum: 3, cancel: 0, net_issue: 3 }] },
    ]);
    expect(JSON.stringify(j)).not.toContain('PU/0001');
  });
  it('exactly ₹1,00,000 is not above the limit, so it stays in B2CS', () => {
    const at = doc({ kind: 'sales', number: 'SL/0009', interState: true, pos: '29', lines: [{ amount: '97087.38', rate: '3' }] });
    expect(at.total).toBe('100000.00');
    const x = gstr1('24X', '2026-11', [at]).json as any;
    expect(x.b2cl).toBeUndefined();
    expect(x.b2cs).toEqual([{ sply_ty: 'INTER', pos: '29', typ: 'OE', rt: 3, txval: 97087.38, iamt: 2912.62, csamt: 0 }]);
  });
  it('before May 2025 Table 12 is one list', () => {
    const old = gstr1('24AAACS1234K1ZN', '2025-04', docs).json as any;
    expect(Object.keys(old.hsn)).toEqual(['data']);
    expect(old.hsn.data.find((h: any) => h.uqc === 'PCS' && h.rt === 3).txval).toBe(201390.01); // 1,500 - 100 registered; 1,00,000 + 1,00,000.01 - 10 unregistered
  });
});

describe('gstr3b', () => {
  it('table 3.2 is only for unregistered buyers', () => {
    const j = gstr3b('24X', '2026-11', [doc({ kind: 'sales', number: 'S9', partyGstin: REG, interState: true, pos: '27', lines: [{ amount: '100', rate: '18' }] })]).json as any;
    expect(j.inter_sup.unreg_details).toEqual([]);
    expect(j.sup_details.osup_det.iamt).toBe(18);
  });
  it('blocked credit is shown and reversed, so net credit equals what the books took', () => {
    const r = gstr3b('24X', '2026-11', [
      doc({ kind: 'sales', number: 'S1', lines: [{ amount: '1000', rate: '18' }, { amount: '100', rate: '0' }] }),
      doc({ kind: 'sales', number: 'S2', interState: true, pos: '29', lines: [{ amount: '500', rate: '3' }] }),
      doc({ kind: 'purchase', number: 'P1', lines: [{ amount: '400', rate: '18' }, { amount: '100', rate: '18', itc: false }, { amount: '70', rate: '0' }] }),
      doc({ kind: 'purchase', number: 'P2', reverseCharge: true, lines: [{ amount: '1000', rate: '5' }] }),
      doc({ kind: 'debit_note', number: 'D1', lines: [{ amount: '100', rate: '18' }] }),
    ]);
    const j = r.json as any;
    expect(j.sup_details.osup_det).toEqual({ txval: 1500, iamt: 15, camt: 90, samt: 90, csamt: 0 });
    expect(j.sup_details.osup_nil_exmp).toEqual({ txval: 100 });
    expect(j.sup_details.isup_rev).toEqual({ txval: 1000, iamt: 0, camt: 25, samt: 25, csamt: 0 });
    expect(j.inter_sup.unreg_details).toEqual([{ pos: '29', txval: 500, iamt: 15 }]);
    expect(j.itc_elg.itc_avl[4]).toEqual({ ty: 'OTH', iamt: 0, camt: 36, samt: 36, csamt: 0 }); // (400 + 100 - 100) x 9%
    expect(j.itc_elg.itc_rev[0]).toEqual({ ty: 'RUL', iamt: 0, camt: 9, samt: 9, csamt: 0 });
    expect(j.itc_elg.itc_net).toEqual({ iamt: 0, camt: 52, samt: 52, csamt: 0 }); // 36 - 9 + 25
    expect(j.inward_sup.isup_details[0]).toEqual({ ty: 'GST', inter: 0, intra: 70 });
    expect(r.payable).toEqual({ igst: '15.00', cgst: '115.00', sgst: '115.00', cess: '0.00' });
  });
});

it('random months: every section adds back to the invoices, to the paisa', () => {
  const r = rng(77);
  const kinds: GstDoc['kind'][] = ['sales', 'sales', 'sales', 'credit_note', 'purchase', 'debit_note'];
  for (let n = 0; n < 400; n++) {
    const docs: GstDoc[] = Array.from({ length: r.int(1, 25) }, (_, i) => {
      const kind = r.pick(kinds), inter = r.next() < 0.5;
      const o = { total: (r.int(1, 30000000) / 100).toFixed(2), interState: r.next() < 0.6, date: '2026-10-01' };
      return doc({
        kind, number: `${kind}/${i + 1}`, interState: inter, pos: inter ? r.pick(['27', '29']) : '24', partyGstin: r.next() < 0.5 ? REG : null, cancelled: r.next() < 0.1,
        reverseCharge: kind === 'purchase' && r.next() < 0.2, original: kind === 'credit_note' && r.next() < 0.7 ? o : null,
        lines: Array.from({ length: r.int(1, 4) }, () => ({ amount: (r.int(1, 30000000) / 100).toFixed(2), rate: r.pick(['0', '0.25', '3', '5', '18', '40']), itc: r.next() < 0.8, hsn: r.pick(['7113', '9988']), qty: '1.25' })),
      });
    });
    const live = docs.filter((d) => !d.cancelled);
    const total = (ds: GstDoc[], h: 'taxable' | 'igst' | 'cgst' | 'sgst' | 'cess', f = (_: any) => true) =>
      ds.reduce((a, d) => a.plus(d.lines.filter(f).reduce((b, l) => b.plus(l[h]), new Decimal(0)).times(d.kind.endsWith('note') ? -1 : 1)), new Decimal(0));
    const g1 = gstr1('24X', '2026-11', docs), out = live.filter((d) => d.kind === 'sales' || d.kind === 'credit_note');
    for (const h of ['taxable', 'igst', 'cgst', 'sgst', 'cess'] as const) {
      expect(g1.summary.reduce((a, s) => a.plus(s[h]), new Decimal(0)).toFixed(2)).toBe(total(out, h).toFixed(2));
      const hs = g1.json.hsn as any, key = { taxable: 'txval', igst: 'iamt', cgst: 'camt', sgst: 'samt', cess: 'csamt' }[h];
      const rows = [...(hs?.hsn_b2b ?? []), ...(hs?.hsn_b2c ?? [])];
      expect(rows.reduce((a: Decimal, x: any) => a.plus(String(x[key])), new Decimal(0)).toFixed(2)).toBe(total(out, h).toFixed(2));
    }
    expect((g1.json.doc_issue as any)?.doc_det.reduce((a: number, d: any) => a + d.docs.reduce((b: number, x: any) => b + x.totnum, 0), 0) ?? 0)
      .toBe(docs.filter((d) => d.kind === 'sales' || d.kind === 'credit_note').length);
    const g3 = gstr3b('24X', '2026-11', docs), j = g3.json;
    const inp = live.filter((d) => d.kind === 'purchase' || d.kind === 'debit_note');
    for (const [h, k] of [['igst', 'iamt'], ['cgst', 'camt'], ['sgst', 'samt'], ['cess', 'csamt']] as const) {
      // 4C net credit = tax on eligible purchase lines, which is what the input ledgers receive.
      expect(new Decimal(String(j.itc_elg.itc_net[k])).toFixed(2)).toBe(total(inp, h, (l) => l.itcEligible).toFixed(2));
      const outRc = live.filter((d) => (d.kind === 'sales' || d.kind === 'credit_note') && !d.reverseCharge);
      expect(new Decimal(String(j.sup_details.osup_det[k])).toFixed(2)).toBe(total(outRc, h).toFixed(2));
    }
  }
});
