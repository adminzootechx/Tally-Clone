import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { http } from '../helpers';

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** A valid made-up GSTIN for a state. */
export function gstin(state: string, pan = 'ABCDE' + String(Math.floor(1000 + Math.random() * 9000)) + 'F'): string {
  const b = `${state}${pan}1Z`;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = CHARS.indexOf(b[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return b + CHARS[(36 - (sum % 36)) % 36];
}

/** A Gujarat company with one GSTIN, bank 5,00,000 against capital, parties in and out of state. Books from 2026-04-01. */
export async function buildGstCo(app: INestApplication) {
  const s = await http(app).post('/api/v1/auth/signup').send({ orgName: 'Org', name: 'Own', email: `g${Date.now()}${Math.random()}@t.test`, password: 'correct horse battery' });
  const auth = { Authorization: `Bearer ${s.body.data.token}` };
  const companyId = (await http(app).post('/api/v1/companies').set(auth).send({ name: 'Maker Co', stateCode: '24', booksFrom: '2026-04-01' })).body.data.id as string;
  const base = `/api/v1/companies/${companyId}`;
  const get = async (p: string) => {
    const r = await http(app).get(base + p).set(auth);
    if (r.status !== 200) throw new Error(`${p}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data;
  };
  const send = (p: string, b: object = {}, key: string = randomUUID()) => http(app).post(base + p).set(auth).set('Idempotency-Key', key).send(b);
  const ok = async (p: string, b: object = {}) => {
    const r = await send(p, b);
    if (r.status > 201) throw new Error(`${p}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data;
  };
  const groups = (await get('/groups')) as { id: string; name: string }[];
  const led = async (name: string, group: string, extra: object = {}) =>
    (await ok('/ledgers', { name, groupId: groups.find((g) => g.name === group)!.id, ...extra })).id as string;
  const L = {
    capital: await led('Capital', 'Capital Account', { openingCr: '500000.00' }),
    bank: await led('Bank', 'Bank Accounts', { openingDr: '500000.00' }),
    sales: await led('Sales', 'Sales Accounts'),
    purchases: await led('Purchases', 'Purchase Accounts'),
    freight: await led('Freight Inward', 'Direct Expenses'),
    jobwork: await led('Job Work Charges', 'Direct Expenses'),
    rent: await led('Rent', 'Indirect Expenses'),
    supplier: await led('Supplier', 'Sundry Creditors', { gstin: gstin('24'), billwise: true }),
    farSupplier: await led('Far Supplier', 'Sundry Creditors', { gstin: gstin('27'), billwise: true }),
    unregistered: await led('Small Vendor', 'Sundry Creditors', { partyStateCode: '24' }),
    worker: await led('Job Worker', 'Sundry Creditors', { gstin: gstin('24'), billwise: true }),
    customer: await led('Customer MH', 'Sundry Debtors', { gstin: gstin('27'), billwise: true, defaultCreditDays: 30 }),
    local: await led('Customer GJ', 'Sundry Debtors', { partyStateCode: '24', billwise: true }),
  };
  const reg = await ok('/gst-registrations', { gstin: gstin('24') });
  const item = async (name: string, unit: string, extra: object = {}) => (await ok('/items', { name, unit, gstRate: '18', hsn: '7108', ...extra })).id as string;
  const types = (await get('/voucher-types')) as { id: string; baseType: string }[];
  const type = (b: string) => types.find((t) => t.baseType === b)!.id;
  const voucher = (b: string, date: string, lines: object[]) => ok('/vouchers', { voucherTypeId: type(b), date, lines });
  const all = async (asOf: string) => {
    const checks = (await get(`/reports/health?asOf=${asOf}`)) as { id: string; ok: boolean; expected: string; actual: string; details: string[] }[];
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    return checks;
  };
  return { auth, companyId, base, get, send, ok, L, reg: reg.id as string, regGstin: reg.gstin as string, item, voucher, type, led, all };
}
