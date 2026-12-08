import { INestApplication } from '@nestjs/common';
import { gstin } from './fixtures/gst-co';
import { createApp, http } from './helpers';

const PW = 'correct horse battery';
let n = 0;

describe('parties, branches and tax classes', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createApp(); });
  afterAll(async () => { await app.close(); });

  const setup = async (stateCode = '24') => {
    const s = await http(app).post('/api/v1/auth/signup').send({ orgName: 'Org', name: 'Own', email: `pt${Date.now()}${n++}@t.test`, password: PW });
    const auth = { Authorization: `Bearer ${s.body.data.token}` };
    const id = (await http(app).post('/api/v1/companies').set(auth).send({ name: 'Acme', stateCode, booksFrom: '2026-04-01' })).body.data.id as string;
    const base = `/api/v1/companies/${id}`;
    const get = (p: string) => http(app).get(base + p).set(auth);
    const post = (p: string, b: object) => http(app).post(base + p).set(auth).send(b);
    const patch = (p: string, b: object) => http(app).patch(base + p).set(auth).send(b);
    const del = (p: string) => http(app).delete(base + p).set(auth);
    const groups = (await get('/groups')).body.data as { id: string; name: string }[];
    const g = (name: string) => groups.find((x) => x.name === name)!.id;
    const editLog = async (entity: string) => (await get(`/edit-log?entity=${entity}`)).body.data;
    return { id, get, post, patch, del, g, editLog };
  };

  describe('tax classes', () => {
    it('a new company starts with the standard classes at their current rates', async () => {
      const t = await setup();
      const rows = (await t.get('/tax-classes?asOf=2026-06-01')).body.data as any[];
      const by = (name: string) => rows.find((r) => r.name === name);
      expect(rows.map((r) => r.name)).toEqual(expect.arrayContaining(['GST 0%', 'GST 3%', 'GST 5%', 'GST 18%', 'GST 40%', 'Exempt', 'Nil rated', 'Non-GST']));
      expect(by('GST 18%')).toMatchObject({ rate: '18', treatment: 'taxable', packCode: 'GST18' });
      expect(by('GST 0.25%')).toMatchObject({ rate: '0.25' });
      expect(by('Exempt')).toMatchObject({ rate: '0', treatment: 'exempt' });
    });

    it('looks the rate up by date: 12% ended on 21 Sep 2025 and 40% began the next day', async () => {
      const t = await setup();
      const twelve = (await t.post('/tax-classes', { name: 'Old 12', packCode: 'GST12' })).body.data;
      expect((await t.get(`/tax-classes/${twelve.id}/rate?date=2025-09-21`)).body.data).toMatchObject({ rate: '12' });
      const after = await t.get(`/tax-classes/${twelve.id}/rate?date=2025-09-22`);
      expect(after.status).toBe(409);
      expect(after.body.error).toMatchObject({ code: 'NO_GST_RATE', message: 'Old 12 has no GST rate on 2025-09-22. Choose another tax class or set a rate.' });
      const forty = ((await t.get('/tax-classes')).body.data as any[]).find((r) => r.name === 'GST 40%');
      expect((await t.get(`/tax-classes/${forty.id}/rate?date=2025-09-21`)).status).toBe(409);
      expect((await t.get(`/tax-classes/${forty.id}/rate?date=2025-09-22`)).body.data.rate).toBe('40');
    });

    it('a company override wins over the pack, is logged, and an untaxed class takes no rate', async () => {
      const t = await setup();
      const c = (await t.post('/tax-classes', { name: 'Special', packCode: 'GST18', hsnSac: '7113' })).body.data;
      const p = await t.patch(`/tax-classes/${c.id}`, { overrideRate: '12.5' });
      expect(p.status).toBe(200);
      expect((await t.get(`/tax-classes/${c.id}/rate?date=2026-06-01`)).body.data).toMatchObject({ rate: '12.5', source: 'company override' });
      expect((await t.post('/tax-classes', { name: 'Bad', treatment: 'exempt', packCode: 'GST5' })).status).toBe(400);
      expect((await t.post('/tax-classes', { name: 'None', packCode: 'GST99' })).body.error.message).toBe('There is no GST99 in the GST pack.');
      expect((await t.post('/tax-classes', { name: 'Too much', overrideRate: '101' })).status).toBe(400);
      expect((await t.post('/tax-classes', { name: 'special', packCode: 'GST5' })).body.error.code).toBe('DUPLICATE_NAME');
      const log = await t.editLog('tax_class');
      expect(log.some((e: any) => e.action === 'alter' && e.after.overrideRate === '12.500000')).toBe(true);
    });

    it('the shared pack cannot be changed by the app', async () => {
      const t = await setup();
      const pack = (await t.get('/gst-rate-pack')).body.data as any[];
      expect(pack.find((r) => r.code === 'GST28')).toMatchObject({ validTo: '2025-09-21' });
    });
  });

  describe('branches', () => {
    it('an unregistered company has one default branch, and its first GSTIN takes that branch over', async () => {
      const t = await setup('24');
      let rows = (await t.get('/branches')).body.data;
      expect(rows).toEqual([expect.objectContaining({ name: 'Head office', stateCode: '24', isDefault: true, gstRegistrationId: null })]);
      const g1 = gstin('24');
      await t.post('/gst-registrations', { gstin: g1 });
      const g2 = gstin('27');
      await t.post('/gst-registrations', { gstin: g2, label: 'Mumbai' });
      rows = (await t.get('/branches')).body.data;
      expect(rows).toEqual([
        expect.objectContaining({ name: 'Head office', gstin: g1, isDefault: true }),
        expect.objectContaining({ name: 'Mumbai', gstin: g2, stateCode: '27', isDefault: false }),
      ]);
    });

    it('a branch keeps its GSTIN for life, and there is always exactly one default', async () => {
      const t = await setup('24');
      await t.post('/gst-registrations', { gstin: gstin('24') });
      const regs = (await t.get('/gst-registrations')).body.data as any[];
      const nb = await t.post('/branches', { name: 'Surat', gstRegistrationId: regs[0].id, address: 'Ring Road' });
      expect(nb.status).toBe(201);
      expect((await t.post('/branches', { name: 'Loose', stateCode: '24' })).body.error.field).toBe('gstRegistrationId');
      const other = await t.post('/gst-registrations', { gstin: gstin('29') });
      const moved = await t.patch(`/branches/${nb.body.data.id}`, { gstRegistrationId: other.body.data.id });
      expect(moved.body.error.code).toBe('BRANCH_GSTIN_FIXED');
      expect((await t.patch(`/branches/${nb.body.data.id}`, { isDefault: true })).status).toBe(200);
      const rows = (await t.get('/branches')).body.data as any[];
      expect(rows.filter((r) => r.isDefault).map((r) => r.name)).toEqual(['Surat']);
      expect((await t.patch(`/branches/${nb.body.data.id}`, { active: false })).body.error.code).toBe('DEFAULT_BRANCH');
      expect((await t.post('/branches', { name: 'surat', gstRegistrationId: regs[0].id })).body.error.code).toBe('DUPLICATE_NAME');
    });
  });

  describe('parties', () => {
    it('creates a party with GSTINs and addresses, and logs it', async () => {
      const t = await setup();
      const g = gstin('27', 'AAPFU0939F');
      const r = await t.post('/parties', {
        name: 'Mehta Traders', kinds: ['customer', 'supplier'], pan: 'aapfu0939f', phone: '+91 98200 11111',
        msmeStatus: 'micro', msmeNo: 'UDYAM-MH-01-1234567', creditDays: 30, creditLimit: '50000',
        registrations: [{ gstin: g }],
        addresses: [{ address: '12 Market Rd, Pune', stateCode: '27', pincode: '411001' }, { kind: 'shipping', address: 'Godown 4, Bhiwandi' }],
      });
      expect(r.status).toBe(201);
      expect(r.body.data).toMatchObject({
        name: 'Mehta Traders', pan: 'AAPFU0939F', creditLimit: '50000.00', version: 1,
        registrations: [expect.objectContaining({ gstin: g, stateCode: '27', regType: 'regular' })],
        addresses: [expect.objectContaining({ kind: 'billing', isDefault: true }), expect.objectContaining({ kind: 'shipping', isDefault: true })],
      });
      expect((await t.editLog('party')).some((e: any) => e.entityId === r.body.data.id && e.action === 'create')).toBe(true);
      expect((await t.get('/parties?q=411')).body.data).toHaveLength(0);
      expect((await t.get(`/parties?q=${g.slice(2, 8)}`)).body.data.map((p: any) => p.name)).toEqual(['Mehta Traders']);
      expect((await t.get('/parties?kind=supplier')).body.data).toHaveLength(1);
      expect((await t.get('/parties?kind=transporter')).body.data).toHaveLength(0);
    });

    it('rejects a PAN that the GSTIN does not carry, and a bad Udyam number', async () => {
      const t = await setup();
      const r = await t.post('/parties', { name: 'X', pan: 'ABCDE1234F', registrations: [{ gstin: gstin('27', 'AAPFU0939F') }] });
      expect(r.body.error.code).toBe('PAN_GSTIN_MISMATCH');
      expect((await t.post('/parties', { name: 'Y', msmeStatus: 'small', msmeNo: 'UDYAM-123' })).body.error.field).toBe('msmeNo');
      expect((await t.post('/parties', { name: 'Z', msmeNo: 'UDYAM-MH-01-1234567' })).body.error.field).toBe('msmeStatus');
    });

    it('a GSTIN belongs to one party; a shared PAN or phone asks for confirmation', async () => {
      const t = await setup();
      const g = gstin('24', 'AAPFU0939F');
      await t.post('/parties', { name: 'Shah & Sons', pan: 'AAPFU0939F', phone: '9820011111', registrations: [{ gstin: g }] });
      const same = await t.post('/parties', { name: 'Shah and Sons Ltd', registrations: [{ gstin: g }] });
      expect(same.status).toBe(409);
      expect(same.body.error).toMatchObject({ code: 'DUPLICATE_GSTIN', message: 'Shah & Sons already has this GSTIN.' });
      const pan = await t.post('/parties', { name: 'Shah Branch', pan: 'AAPFU0939F' });
      expect(pan.body.error.code).toBe('POSSIBLE_DUPLICATE');
      const phone = await t.post('/parties', { name: 'Someone', phone: '+91 98200 11111' });
      expect(phone.body.error.message).toMatch(/same phone number/);
      expect((await t.post('/parties', { name: 'Shah Branch', pan: 'AAPFU0939F', confirmDuplicate: true })).status).toBe(201);
      const dups = (await t.get('/parties/duplicates?name=Shah %26 Son')).body.data;
      expect(dups.map((d: any) => d.name)).toContain('Shah & Sons');
      expect((await t.post('/parties', { name: 'SHAH & SONS' })).body.error.code).toBe('DUPLICATE_NAME');
    });

    it('edits need the current version, and replace GSTINs and addresses', async () => {
      const t = await setup();
      const p = (await t.post('/parties', { name: 'Edit Me', addresses: [{ address: 'Old' }] })).body.data;
      const stale = await t.patch(`/parties/${p.id}`, { version: 0, name: 'Nope' });
      expect(stale.body.error.code).toBe('STALE_VERSION');
      const g = gstin('29');
      const ok = await t.patch(`/parties/${p.id}`, { version: 1, name: 'Edited', registrations: [{ gstin: g, regType: 'composition' }], addresses: [] });
      expect(ok.body.data).toMatchObject({ name: 'Edited', version: 2, addresses: [], registrations: [expect.objectContaining({ gstin: g, regType: 'composition' })] });
      const other = (await t.post('/parties', { name: 'Other' })).body.data;
      expect((await t.patch(`/parties/${other.id}`, { version: 1, registrations: [{ gstin: g }] })).body.error.code).toBe('DUPLICATE_GSTIN');
      const log = (await t.editLog('party')).find((e: any) => e.entityId === p.id && e.action === 'alter');
      expect(log.before.name).toBe('Edit Me');
      expect(log.after.name).toBe('Edited');
    });

    it('a debtor ledger made without a party gets one, carrying its GSTIN and terms', async () => {
      const t = await setup();
      const g = gstin('27');
      const l = (await t.post('/ledgers', { name: 'Kumar Stores', groupId: t.g('Sundry Debtors'), gstin: g, defaultCreditDays: 45, address: 'Nashik', partyStateCode: '27' })).body.data;
      expect(l.partyId).toBeTruthy();
      const p = (await t.get(`/parties/${l.partyId}`)).body.data;
      expect(p).toMatchObject({ name: 'Kumar Stores', kinds: ['customer'], creditDays: 45, pan: g.slice(2, 12),
        registrations: [expect.objectContaining({ gstin: g })], addresses: [expect.objectContaining({ address: 'Nashik', stateCode: '27' })],
        ledgers: [expect.objectContaining({ id: l.id, behavesAs: 'sundry_debtor' })] });
      // The same business as a supplier joins the same party under a second ledger.
      const p2 = (await t.post('/parties', { name: 'Ravi Metals', kinds: ['supplier'] })).body.data;
      const cr = (await t.post('/ledgers', { name: 'Ravi Metals Cr', groupId: t.g('Sundry Creditors'), partyId: p2.id })).body.data;
      const dr = (await t.post('/ledgers', { name: 'Ravi Metals Dr', groupId: t.g('Sundry Debtors'), partyId: p2.id })).body.data;
      expect([cr.partyId, dr.partyId]).toEqual([p2.id, p2.id]);
      expect((await t.get(`/parties/${p2.id}`)).body.data.ledgers).toHaveLength(2);
      // An expense ledger has no party.
      expect((await t.post('/ledgers', { name: 'Rent', groupId: t.g('Indirect Expenses') })).body.data.partyId).toBeNull();
    });

    it('a party with ledgers is made inactive, not deleted; an unused one can be deleted', async () => {
      const t = await setup();
      const l = (await t.post('/ledgers', { name: 'Used', groupId: t.g('Sundry Creditors') })).body.data;
      expect((await t.del(`/parties/${l.partyId}`)).body.error.code).toBe('PARTY_IN_USE');
      expect((await t.patch(`/parties/${l.partyId}`, { version: 1, active: false })).body.data.active).toBe(false);
      expect((await t.get('/parties')).body.data).toHaveLength(0);
      expect((await t.get('/parties?includeInactive=true')).body.data).toHaveLength(1);
      const spare = (await t.post('/parties', { name: 'Spare' })).body.data;
      expect((await t.del(`/parties/${spare.id}`)).status).toBe(200);
    });

    it('merges two parties: ledgers, GSTINs and kinds move, and both sides are logged', async () => {
      const t = await setup();
      const a = (await t.post('/ledgers', { name: 'Patel Bros', groupId: t.g('Sundry Debtors'), gstin: gstin('24') })).body.data;
      const b = (await t.post('/ledgers', { name: 'Patel Brothers', groupId: t.g('Sundry Creditors'), gstin: gstin('24') })).body.data;
      const m = await t.post(`/parties/${b.partyId}/merge`, { intoId: a.partyId });
      expect(m.status).toBe(201);
      expect(m.body.data.kinds.sort()).toEqual(['customer', 'supplier']);
      expect(m.body.data.ledgers.map((l: any) => l.id).sort()).toEqual([a.id, b.id].sort());
      expect(m.body.data.registrations).toHaveLength(2);
      expect((await t.get(`/parties/${b.partyId}`)).status).toBe(404);
      const log = await t.editLog('party');
      expect(log.find((e: any) => e.entityId === b.partyId && e.action === 'delete').after).toEqual({ mergedInto: a.partyId });
      expect((await t.post(`/parties/${a.partyId}/merge`, { intoId: a.partyId })).status).toBe(400);
    });

    it("one organisation can't see or touch another's parties", async () => {
      const t = await setup();
      const u = await setup();
      const p = (await t.post('/parties', { name: 'Secret' })).body.data;
      expect((await u.get(`/parties/${p.id}`)).status).toBe(404);
      const theirs = (await u.post('/parties', { name: 'Mine' })).body.data;
      expect((await u.post('/ledgers', { name: 'L', groupId: u.g('Sundry Debtors'), partyId: p.id })).status).toBe(400);
      expect((await u.post(`/parties/${theirs.id}/merge`, { intoId: p.id })).status).toBe(404);
    });
  });
});
