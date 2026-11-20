import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DB } from '../../src/db/database';
import { withOrgTx } from '../../src/db/tx';
import { http } from '../helpers';

const PW = 'correct horse battery';

/** A small trading company (books from 2026-04-01); shared by the statements and later report tests. */
export async function buildTradingCo(app: INestApplication) {
  const s = await http(app).post('/api/v1/auth/signup')
    .send({ orgName: 'Org', name: 'Own', email: `tc${Date.now()}${Math.random()}@t.test`, password: PW });
  const token = s.body.data.token as string;
  const auth = { Authorization: `Bearer ${token}` };
  const companyId = (await http(app).post('/api/v1/companies').set(auth).send({ name: 'Trading Co', stateCode: '27', booksFrom: '2026-04-01' })).body.data.id as string;
  const orgId = (await http(app).get('/api/v1/me').set(auth)).body.data.orgId as string;
  const base = `/api/v1/companies/${companyId}`;
  const groups = (await http(app).get(`${base}/groups`).set(auth)).body.data as any[];
  const gid = (n: string) => groups.find((g) => g.name === n).id as string;
  const mk = async (name: string, group: string, extra: object = {}) =>
    (await http(app).post(`${base}/ledgers`).set(auth).send({ name, groupId: gid(group), ...extra })).body.data.id as string;
  const ledgers = {
    capital: await mk('Capital', 'Capital Account', { openingCr: '500000.00' }),
    hdfc: await mk('HDFC', 'Bank Accounts', { openingDr: '300000.00' }),
    furniture: await mk('Furniture', 'Fixed Assets', { openingDr: '150000.00' }),
    mehta: await mk('Mehta', 'Sundry Debtors'),
    reliance: await mk('Reliance', 'Sundry Creditors'),
    sales: await mk('Sales', 'Sales Accounts'),
    purchases: await mk('Purchases', 'Purchase Accounts'),
    freight: await mk('Freight Inward', 'Direct Expenses'),
    rent: await mk('Rent', 'Indirect Expenses'),
    interest: await mk('Interest Received', 'Indirect Incomes'),
  };
  const db = app.get(DB);
  const types = await withOrgTx(db, orgId, (tx) => tx.selectFrom('voucher_types').select(['id', 'base_type']).where('company_id', '=', companyId).execute());
  const T = (b: string) => types.find((t) => t.base_type === b)!.id;
  const post = async (type: string, date: string, lines: object[]) => {
    const r = await http(app).post(`${base}/vouchers`).set(auth).set('Idempotency-Key', randomUUID()).send({ voucherTypeId: T(type), date, lines });
    expect(r.status).toBe(201);
    return r.body.data.id as string;
  };
  const L = ledgers;
  const voucherIds = {
    sales: await post('journal', '2026-05-10', [{ ledgerId: L.mehta, dr: '200000.00' }, { ledgerId: L.sales, cr: '200000.00' }]),
    purchase: await post('journal', '2026-06-05', [{ ledgerId: L.purchases, dr: '120000.00' }, { ledgerId: L.reliance, cr: '120000.00' }]),
    freight: await post('payment', '2026-06-10', [{ ledgerId: L.freight, dr: '5000.00' }, { ledgerId: L.hdfc, cr: '5000.00' }]),
    rent: await post('payment', '2026-07-01', [{ ledgerId: L.rent, dr: '25000.00' }, { ledgerId: L.hdfc, cr: '25000.00' }]),
    interest: await post('receipt', '2026-08-15', [{ ledgerId: L.hdfc, dr: '2000.00' }, { ledgerId: L.interest, cr: '2000.00' }]),
    receipt: await post('receipt', '2026-09-20', [{ ledgerId: L.hdfc, dr: '150000.00' }, { ledgerId: L.mehta, cr: '150000.00' }]),
  };
  return { companyId, orgId, token, base, ledgers, voucherIds, typeId: T, post };
}
