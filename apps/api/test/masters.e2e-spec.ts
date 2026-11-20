import { INestApplication } from '@nestjs/common';
import { createApp, http } from './helpers';

let n = 0;
const PW = 'correct horse battery';
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('masters', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createApp(); });
  afterAll(async () => { await app.close(); });

  const setup = async () => {
    const s = await http(app).post('/api/v1/auth/signup')
      .send({ orgName: 'Org', name: 'Own', email: `ms${Date.now()}${n++}@t.test`, password: PW });
    const token = s.body.data.token as string;
    const c = await http(app).post('/api/v1/companies').set(bearer(token))
      .send({ name: 'Acme', stateCode: '27', booksFrom: '2026-04-01' });
    const id = c.body.data.id as string;
    const base = `/api/v1/companies/${id}`;
    const groups = (await http(app).get(`${base}/groups`).set(bearer(token))).body.data as any[];
    const g = (name: string) => groups.find((x) => x.name === name).id as string;
    const post = (path: string, body: object) => http(app).post(`${base}/${path}`).set(bearer(token)).send(body);
    const patch = (path: string, body: object) => http(app).patch(`${base}/${path}`).set(bearer(token)).send(body);
    const get = (path: string) => http(app).get(`${base}/${path}`).set(bearer(token));
    const del = (path: string) => http(app).delete(`${base}/${path}`).set(bearer(token));
    return { token, id, base, g, post, patch, get, del };
  };

  it('rejects an opening balance on an expense ledger', async () => {
    const t = await setup();
    const r = await t.post('ledgers', { name: 'Rent', groupId: t.g('Indirect Expenses'), openingDr: '100.00' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({ code: 'OPENING_NOT_ALLOWED', message: "Income and expense ledgers can't have an opening balance." });
  });

  it('rejects duplicate names case-insensitively', async () => {
    const t = await setup();
    expect((await t.post('ledgers', { name: 'Mehta', groupId: t.g('Sundry Debtors') })).status).toBe(201);
    const r = await t.post('ledgers', { name: 'MEHTA', groupId: t.g('Sundry Debtors') });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'DUPLICATE_NAME', message: 'A ledger called MEHTA already exists.' });
  });

  it('stores signed opening, returns balance, validates billwise/gstin/code', async () => {
    const t = await setup();
    const r = await t.post('ledgers', { name: 'Vendor', groupId: t.g('Sundry Creditors'), openingCr: '250.50', billwise: true, code: 'V1', gstin: '27AAPFU0939F1ZV' });
    expect(r.status).toBe(201);
    const got = await t.get(`ledgers/${r.body.data.id}`);
    expect(got.body.data).toMatchObject({ name: 'Vendor', code: 'V1', balance: { dr: '', cr: '250.50' } });
    expect((await t.post('ledgers', { name: 'V2', groupId: t.g('Sundry Creditors'), code: 'V1' })).body.error.code).toBe('DUPLICATE_CODE');
    expect((await t.post('ledgers', { name: 'Bad', groupId: t.g('Sundry Creditors'), gstin: '27AAPFU0939F1ZX' })).body.error)
      .toMatchObject({ code: 'INVALID_GSTIN', field: 'gstin' });
    expect((await t.post('ledgers', { name: 'Bw', groupId: t.g('Indirect Expenses'), billwise: true })).body.error.code).toBe('BILLWISE_NOT_ALLOWED');
    expect((await t.post('ledgers', { name: 'Both', groupId: t.g('Sundry Debtors'), openingDr: '1.00', openingCr: '1.00' })).body.error)
      .toMatchObject({ code: 'INVALID_AMOUNT', field: 'openingDr' });
    // group change re-validates opening
    const mv = await t.patch(`ledgers/${r.body.data.id}`, { groupId: t.g('Indirect Expenses'), billwise: false });
    expect(mv.body.error.code).toBe('OPENING_NOT_ALLOWED');
  });

  it('searches prefix matches before contains matches and excludes inactive', async () => {
    const t = await setup();
    for (const name of ['Kamehta Traders', 'Mehta Packaging LLP', 'Gone Meh']) {
      await t.post('ledgers', { name, groupId: t.g('Sundry Debtors') });
    }
    const gone = (await t.get('ledgers/search?q=gone')).body.data[0];
    expect((await t.del(`ledgers/${gone.id}`)).status).toBe(200);
    const r = await t.get('ledgers/search?q=meh');
    expect(r.body.data.map((x: any) => x.name)).toEqual(['Mehta Packaging LLP', 'Kamehta Traders']);
    expect(r.body.data[0]).toMatchObject({ groupName: 'Sundry Debtors', balance: { dr: '0.00', cr: '' } });
    const bank = await t.get('ledgers/search?q=cash&context=bank_cash');
    expect(bank.body.data.map((x: any) => x.name)).toEqual(['Cash']);
    expect((await t.get('ledgers/search?q=meh&context=bank_cash')).body.data).toEqual([]);
  });

  it('hides a ledger from another org', async () => {
    const a = await setup();
    const b = await setup();
    const l = await a.post('ledgers', { name: 'Secret', groupId: a.g('Sundry Debtors') });
    expect((await http(app).get(`${b.base}/ledgers/${l.body.data.id}`).set(bearer(b.token))).status).toBe(404);
    expect((await http(app).get(`${a.base}/ledgers/${l.body.data.id}`).set(bearer(b.token))).status).toBe(404);
    expect((await a.get('ledgers/not-a-uuid')).status).toBe(404);
  });

  it('groups: inherit, system protections, in-use delete', async () => {
    const t = await setup();
    const r = await t.post('groups', { name: 'Hardware Debtors', parentId: t.g('Sundry Debtors') });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ nature: 'asset', behavesAs: 'sundry_debtor', parentId: t.g('Sundry Debtors') });
    expect((await t.post('groups', { name: 'Top' })).body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'parentId' });
    const mv = await t.patch(`groups/${t.g('Sundry Debtors')}`, { parentId: t.g('Fixed Assets') });
    expect(mv.status).toBe(409);
    expect(mv.body.error).toMatchObject({ code: 'SYSTEM_GROUP', message: 'Built-in groups can be renamed but not moved or deleted.' });
    expect((await t.patch(`groups/${t.g('Sundry Debtors')}`, { name: 'Customers' })).status).toBe(200);
    await t.post('ledgers', { name: 'L1', groupId: r.body.data.id });
    const del = await t.del(`groups/${r.body.data.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('GROUP_IN_USE');
    expect((await t.del(`groups/${t.g('Fixed Assets')}`)).body.error.code).toBe('SYSTEM_GROUP');
  });

  it('viewer can read but not write', async () => {
    const t = await setup();
    const email = `mv${Date.now()}${n++}@t.test`;
    await http(app).post(`${t.base}/members`).set(bearer(t.token)).send({ email, name: 'V', role: 'viewer', password: PW });
    const vt = (await http(app).post('/api/v1/auth/login').send({ email, password: PW })).body.data.token;
    expect((await http(app).get(`${t.base}/groups`).set(bearer(vt))).status).toBe(200);
    expect((await http(app).post(`${t.base}/ledgers`).set(bearer(vt)).send({ name: 'X', groupId: t.g('Sundry Debtors') })).status).toBe(403);
  });

  it('group moves: propagate, billwise block, cycle, cross-nature', async () => {
    const t = await setup();
    const a = (await t.post('groups', { name: 'A', parentId: t.g('Sundry Debtors') })).body.data.id;
    const b = (await t.post('groups', { name: 'B', parentId: a })).body.data.id;
    const led = (await t.post('ledgers', { name: 'Bw', groupId: b, billwise: true })).body.data.id;
    const blocked = await t.patch(`groups/${a}`, { parentId: t.g('Fixed Assets') });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({ code: 'BILLWISE_LEDGERS_IN_GROUP', field: 'parentId' });
    expect((await t.patch(`ledgers/${led}`, { billwise: false })).status).toBe(200);
    const ok = await t.patch(`groups/${a}`, { parentId: t.g('Fixed Assets') });
    expect(ok.status).toBe(200);
    expect(ok.body.data.behavesAs).toBeNull();
    const list = (await t.get('groups')).body.data as any[];
    expect(list.find((x) => x.id === b).behavesAs).toBeNull();
    const cyc = await t.patch(`groups/${a}`, { parentId: b });
    expect(cyc.status).toBe(400);
    expect(cyc.body.error.field).toBe('parentId');
    const nat = await t.patch(`groups/${a}`, { parentId: t.g('Capital Account') });
    expect(nat.status).toBe(400);
    expect(nat.body.error.field).toBe('parentId');
  });

  it('system ledger cannot be deleted; soft-deleted ledger stays readable', async () => {
    const t = await setup();
    const pl = (await t.get('ledgers/search?q=profit')).body.data[0];
    const d = await t.del(`ledgers/${pl.id}`);
    expect(d.status).toBe(409);
    expect(d.body.error.code).toBe('SYSTEM_LEDGER');
    const l = (await t.post('ledgers', { name: 'Temp', groupId: t.g('Sundry Debtors') })).body.data.id;
    expect((await t.patch(`ledgers/${l}`, { active: false })).body.data.active).toBe(false);
    expect((await t.get('ledgers/search?q=temp')).body.data).toEqual([]);
    expect((await t.get(`ledgers/${l}`)).body.data).toMatchObject({ id: l, active: false });
    expect((await t.patch(`ledgers/${l}`, { active: true })).body.data.active).toBe(true);
    expect((await t.get('ledgers/search?q=temp')).body.data).toHaveLength(1);
    expect((await t.patch(`ledgers/${pl.id}`, { active: false })).body.error.code).toBe('SYSTEM_LEDGER_INACTIVE');
    expect((await t.patch(`ledgers/${l}`, { active: 'no' })).status).toBe(400);
  });

  it('deleting an unused ledger frees its name; a used one is blocked', async () => {
    const t = await setup();
    const l = (await t.post('ledgers', { name: 'Temp', groupId: t.g('Sundry Debtors') })).body.data.id;
    expect((await t.del(`ledgers/${l}`)).status).toBe(200);
    expect((await t.get(`ledgers/${l}`)).status).toBe(404);
    expect((await t.post('ledgers', { name: 'Temp', groupId: t.g('Sundry Debtors') })).status).toBe(201);
  });

  it('normalises GSTIN, distinguishes length vs validity, tolerates array q', async () => {
    const t = await setup();
    const ok = await t.post('ledgers', { name: 'G', groupId: t.g('Sundry Debtors'), gstin: ' 27aapfu0939f1zv ' });
    expect(ok.body.data.gstin).toBe('27AAPFU0939F1ZV');
    const short = await t.post('ledgers', { name: 'G2', groupId: t.g('Sundry Debtors'), gstin: '27AAPFU0939F1Z' });
    expect(short.body.error).toMatchObject({ code: 'INVALID_GSTIN', message: 'GSTIN has 15 characters; this has 14.' });
    const bad = await t.post('ledgers', { name: 'G3', groupId: t.g('Sundry Debtors'), gstin: '27AAPFU0939F1ZX' });
    expect(bad.body.error).toMatchObject({ code: 'INVALID_GSTIN', message: "This GSTIN isn't valid. Check it for typos.", field: 'gstin' });
    expect((await t.get('ledgers/search?q=a&q=b')).status).toBe(200);
  });
});
