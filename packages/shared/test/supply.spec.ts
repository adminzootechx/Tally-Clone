import { computeInvoice, gstr1, gstr3b, GstDoc, stateTaxName, supplyRoute, taxBreakup } from '../src';

describe('where the tax goes', () => {
  it('is CGST and SGST within a state and IGST across states', () => {
    expect(supplyRoute('24', '24', 'regular')).toEqual({ interState: false, taxCharged: true });
    expect(supplyRoute('24', '27', 'regular')).toEqual({ interState: true, taxCharged: true });
    expect(supplyRoute('24', '24', 'deemed_export')).toEqual({ interState: false, taxCharged: true });
  });
  it('is always IGST to a SEZ or abroad, even in the same state, and nothing under bond or LUT', () => {
    for (const t of ['sez_wp', 'export_wp'] as const) expect(supplyRoute('24', '24', t)).toEqual({ interState: true, taxCharged: true });
    for (const t of ['sez_wop', 'export_wop'] as const) expect(supplyRoute('24', undefined, t)).toEqual({ interState: true, taxCharged: false });
  });
  it('names the state half UTGST only in a union territory without its own legislature', () => {
    for (const ut of ['04', '26', '31', '35', '38']) expect(stateTaxName(ut)).toBe('UTGST');
    for (const s of ['01', '07', '24', '34', undefined]) expect(stateTaxName(s)).toBe('SGST');
  });
  it('charges nothing when no tax is charged, and ignores "rate includes tax"', () => {
    const r = computeInvoice({ interState: true, untaxed: true, lines: [{ amount: '118', gstRate: '18', cessRate: '1', taxInclusive: true }] });
    expect(r.totals).toMatchObject({ taxable: '118.00', igst: '0.00', cess: '0.00', tax: '0.00', grandTotal: '118.00' });
  });
});

describe('tax breakdown by rate', () => {
  const line = (gstRate: string, taxable: string, o: object = {}) => ({ gstRate, taxable, cgst: '0.00', sgst: '0.00', igst: '0.00', cess: '0.00', ...o });
  it('adds lines of a rate and splits the rate in half for CGST and SGST', () => {
    expect(taxBreakup([line('18.000000', '100.00', { cgst: '9.00', sgst: '9.00' }), line('18', '50.00', { cgst: '4.50', sgst: '4.50' }), line('3', '10.00', { cgst: '0.15', sgst: '0.15' }), line('0.25', '400.00', { cgst: '0.50', sgst: '0.50' })], false)).toEqual([
      { gstRate: '0.25', halfRate: '0.125', taxable: '400.00', cgst: '0.50', sgst: '0.50', igst: '0.00', cess: '0.00', tax: '1.00' },
      { gstRate: '3', halfRate: '1.5', taxable: '10.00', cgst: '0.15', sgst: '0.15', igst: '0.00', cess: '0.00', tax: '0.30' },
      { gstRate: '18', halfRate: '9', taxable: '150.00', cgst: '13.50', sgst: '13.50', igst: '0.00', cess: '0.00', tax: '27.00' },
    ]);
  });
  it('shows the whole rate for IGST', () => {
    expect(taxBreakup([line('18', '100.00', { igst: '18.00' })], true)).toEqual([{ gstRate: '18', halfRate: '9', taxable: '100.00', cgst: '0.00', sgst: '0.00', igst: '18.00', cess: '0.00', tax: '18.00' }]);
  });
});

describe('zero-rated and deemed export sales in the returns', () => {
  const REG = '27AABCS2211L1Z0';
  const doc = (o: Partial<GstDoc> & { number: string; supplyType: GstDoc['supplyType']; lines: [string, string, string][] }): GstDoc => ({
    kind: 'sales', series: 's', date: '2026-11-10', cancelled: false, partyGstin: null, pos: '', interState: true, reverseCharge: false, total: '1000.00', original: null, ...o,
    lines: o.lines.map(([taxable, rate, igst]) => ({ hsn: '7113', unit: 'pcs', qty: '1', rate, taxable, igst, cgst: '0.00', sgst: '0.00', cess: '0.00', itcEligible: true })),
  });
  const docs = [
    doc({ number: 'EX/1', supplyType: 'export_wp', total: '1180.00', lines: [['1000.00', '18', '180.00']] }),
    doc({ number: 'EX/2', supplyType: 'export_wop', total: '550.00', lines: [['500.00', '3', '0.00'], ['50.00', '0', '0.00']] }),
    doc({ number: 'CN/1', kind: 'credit_note', supplyType: 'export_wop', total: '100.00', lines: [['100.00', '3', '0.00']] }),
    doc({ number: 'SZ/1', supplyType: 'sez_wop', partyGstin: REG, pos: '27', total: '200.00', lines: [['200.00', '18', '0.00']] }),
    doc({ number: 'SZ/2', supplyType: 'sez_wp', partyGstin: REG, pos: '27', total: '118.00', lines: [['100.00', '18', '18.00']] }),
    doc({ number: 'DE/1', supplyType: 'deemed_export', partyGstin: REG, pos: '27', total: '118.00', lines: [['100.00', '18', '18.00']] }),
  ];

  it('lists exports in table 6A with flat items and no CGST or SGST', () => {
    const j = gstr1('24AAACS1234K1ZN', '2026-11', docs).json as any;
    expect(j.exp).toEqual([
      { exp_typ: 'WPAY', inv: [{ inum: 'EX/1', idt: '10-11-2026', val: 1180, itms: [{ rt: 18, txval: 1000, iamt: 180, csamt: 0 }] }] },
      { exp_typ: 'WOPAY', inv: [{ inum: 'EX/2', idt: '10-11-2026', val: 550, itms: [{ rt: 0, txval: 50, iamt: 0, csamt: 0 }, { rt: 3, txval: 500, iamt: 0, csamt: 0 }] }] },
    ]);
    expect(j.cdnur).toEqual([{ typ: 'EXPWOP', ntty: 'C', nt_num: 'CN/1', nt_dt: '10-11-2026', val: 100, itms: [{ num: 1, itm_det: { txval: 100, rt: 3, iamt: 0, csamt: 0 } }] }]);
    expect(j.nil).toBeUndefined();
    expect(j.b2cs).toBeUndefined();
    expect(j.b2cl).toBeUndefined();
  });
  it('marks SEZ and deemed export invoices to registered buyers', () => {
    const j = gstr1('24AAACS1234K1ZN', '2026-11', docs).json as any;
    expect(j.b2b[0].inv.map((i: any) => [i.inum, i.inv_typ])).toEqual([['SZ/1', 'SEWOP'], ['DE/1', 'DE'], ['SZ/2', 'SEWP']]);
  });
  it('summarises table 6A', () => {
    expect(gstr1('24AAACS1234K1ZN', '2026-11', docs).summary.find((s) => s.section === 'exp')).toMatchObject({ count: 2, taxable: '1550.00', igst: '180.00' });
  });
  it('puts zero-rated sales in 3.1(b) of GSTR-3B and deemed exports in 3.1(a)', () => {
    const r = gstr3b('24AAACS1234K1ZN', '2026-11', docs);
    const j = r.json as any;
    // 1000 + 550 - 100 + 200 + 100
    expect(j.sup_details.osup_zero).toEqual({ txval: 1750, iamt: 198, csamt: 0 });
    expect(j.sup_details.osup_det).toMatchObject({ txval: 100, iamt: 18 });
    expect(j.sup_details.osup_nil_exmp.txval).toBe(0);
    expect(j.inter_sup.unreg_details).toEqual([]);
    expect(r.payable.igst).toBe('216.00');
    expect(r.summary.find((s) => s.section === '3.1b')).toMatchObject({ taxable: '1750.00', igst: '198.00' });
  });
});
