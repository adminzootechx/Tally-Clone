// Fills a local FileIt with a made-up company, through the real API. Run: node apps/api/scripts/seed-demo.mjs
// Sign in with the account below. Local development only.
import { randomUUID } from 'node:crypto';
const URL_ = process.env.BAHI_URL ?? 'http://localhost:3000';
if (!['localhost', '127.0.0.1'].includes(new URL(URL_).hostname)) throw new Error('The demo data is for a local server only.');
export const DEMO = { email: 'demo@bahi.test', password: 'sample books 2026' };

let token;
const call = async (method, path, body) => {
  const r = await fetch(`${URL_}/api/v1${path}`, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  const j = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(j.error)}`);
  return j.data;
};
const CH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const gstin = (state, pan) => {
  const b = `${state}${pan}1Z`;
  let s = 0;
  for (let i = 0; i < 14; i++) { const p = CH.indexOf(b[i]) * (i % 2 ? 2 : 1); s += Math.floor(p / 36) + (p % 36); }
  return b + CH[(36 - (s % 36)) % 36];
};

try { token = (await call('POST', '/auth/login', DEMO)).token; } catch { token = (await call('POST', '/auth/signup', { orgName: 'Sample Group', name: 'Demo Owner', ...DEMO })).token; }
const co = (await call('POST', '/companies', { name: `Sample Jewels ${new Date().toISOString().slice(11, 19)}`, stateCode: '24', booksFrom: '2026-04-01' })).id;
const B = `/companies/${co}`, post = (p, b) => call('POST', B + p, b);
const groups = await call('GET', `${B}/groups`), types = await call('GET', `${B}/voucher-types`);
const led = async (name, group, x = {}) => (await post('/ledgers', { name, groupId: groups.find((g) => g.name === group).id, ...x })).id;
const V = (base, date, lines, narration) => post('/vouchers', { voucherTypeId: types.find((t) => t.baseType === base).id, date, lines, narration });
const guj = (await post('/gst-registrations', { gstin: gstin('24', 'AAACS1234K'), label: 'Surat' })).id;
const mum = (await post('/gst-registrations', { gstin: gstin('27', 'AAACS1234K'), label: 'Mumbai' })).id;

const sales = await led('Sales', 'Sales Accounts'), pur = await led('Purchases', 'Purchase Accounts');
const job = await led('Making charges', 'Direct Expenses'), freight = await led('Freight inward', 'Direct Expenses');
const rent = await led('Rent', 'Indirect Expenses'), power = await led('Electricity', 'Indirect Expenses'), interest = await led('Interest received', 'Indirect Incomes');
await led('Owner capital', 'Capital Account', { openingCr: '6500000.00' });
const bank = await led('HDFC Current', 'Bank Accounts', { openingDr: '5400000.00', bankAccountNoLast4: '4471' });
await led('Machinery', 'Fixed Assets', { openingDr: '350000.00' });
const bullion = await led('Surat Bullion', 'Sundry Creditors', { gstin: gstin('24', 'AABCB2211L'), billwise: true, defaultCreditDays: 7 });
const diamonds = await led('Mahavir Gems', 'Sundry Creditors', { gstin: gstin('27', 'AACFM8890Q'), billwise: true, defaultCreditDays: 45 });
const karigar = await led('Ganesh Karigar', 'Sundry Creditors', { gstin: gstin('24', 'AAGPG4410R'), billwise: true, defaultCreditDays: 15 });
const shah = await led('Shah Jewellers', 'Sundry Debtors', { gstin: gstin('27', 'AADCS7712M'), billwise: true, defaultCreditDays: 30 });
const patel = await led('Patel and Sons', 'Sundry Debtors', { gstin: gstin('24', 'AAEFP5533N'), billwise: true, defaultCreditDays: 15 });
const mehta = await led('Mehta Gold House', 'Sundry Debtors', { gstin: gstin('29', 'AAFCM6621P'), billwise: true, defaultCreditDays: 60 });
await V('contra', '2026-04-02', [{ ledgerId: (await call('GET', `${B}/ledgers`)).find((l) => l.name === 'Cash').id, dr: '50000.00' }, { ledgerId: bank, cr: '50000.00' }], 'Cash for the counter');

const item = async (name, unit, rate, hsn, x = {}) => (await post('/items', { name, unit, gstRate: rate, hsn, ...x })).id;
const gold = await item('Gold 24K', 'g', '3', '7108', { openingQty: '50', openingValue: '700000.00' });
const stone = await item('Lab diamond melee', 'ct', '1.5', '7104', { openingQty: '10', openingValue: '50000.00' });
const ring = await item('Diamond ring 18K', 'pcs', '3', '7113');
const chain = await item('Gold chain 22K', 'pcs', '3', '7113');

const buy = (date, party, no, lines, x = {}) => post('/invoices', { type: 'purchase', date, partyLedgerId: party, gstRegistrationId: guj, supplierInvoiceNo: no, lines, ...x });
const sell = (date, party, lines, x = {}) => post('/invoices', { type: 'sales', date, partyLedgerId: party, gstRegistrationId: guj, roundToRupee: true, lines, ...x });
const settle = (base, date, party, inv, amount) => V(base, date, base === 'receipt'
  ? [{ ledgerId: bank, dr: amount }, { ledgerId: party, cr: amount, bills: [{ kind: 'agst_ref', billName: inv.billName, amount }] }]
  : [{ ledgerId: party, dr: amount, bills: [{ kind: 'agst_ref', billName: inv.billName, amount }] }, { ledgerId: bank, cr: amount }]);

const months = ['04', '05', '06', '07', '08', '09', '10', '11'];
for (const [i, m] of months.entries()) {
  const d = (n) => `2026-${m}-${String(n).padStart(2, '0')}`;
  const g = await buy(d(3), bullion, `SB/${101 + i}`, [{ itemId: gold, ledgerId: pur, qty: (40 + i * 3).toFixed(3), rate: (12150 + i * 145).toFixed(2), gstRate: '3' }]);
  if (i % 2 === 0) await buy(d(4), diamonds, `MG/${31 + i}`, [{ itemId: stone, ledgerId: pur, qty: '12.5', rate: '4980.00', gstRate: '1.5' }]);
  await settle('payment', d(9), bullion, g, g.payable);
  const k = await buy(d(12), karigar, `GK/${11 + i}`, [{ ledgerId: job, amount: (21000 + i * 1500).toFixed(2), description: 'Making charges', hsn: '9988', gstRate: '5' }], { tdsRate: '1' });
  await post('/stock-journals', { date: d(13), consume: [{ itemId: gold, qty: (22 + i).toFixed(3) }, { itemId: stone, qty: '4.25' }], produce: [{ itemId: ring, qty: String(6 + i) }], addCost: k.taxable, narration: 'Rings from Ganesh' });
  await post('/stock-journals', { date: d(13), consume: [{ itemId: gold, qty: '14' }], produce: [{ itemId: chain, qty: '2' }], narration: 'Chains' });
  if (i % 3) await settle('payment', d(26), karigar, k, k.payable);
  const a = await sell(d(16), shah, [{ itemId: ring, ledgerId: sales, qty: String(3 + (i % 3)), rate: (88500 + i * 900).toFixed(2), gstRate: '3' }]);
  const b = await sell(d(18), patel, [{ itemId: chain, ledgerId: sales, qty: '1', rate: (118000 + i * 1250).toFixed(2), gstRate: '3', discountPct: '2.5' }]);
  if (i % 2) await sell(d(20), mehta, [{ itemId: ring, ledgerId: sales, qty: '2', rate: (91000 + i * 900).toFixed(2), gstRate: '3' }]);
  if (i < 6) await settle('receipt', d(27), shah, a, a.total);
  if (i !== 2 && i < 7) await settle('receipt', d(25), patel, b, b.total);
  await V('payment', d(5), [{ ledgerId: rent, dr: '38000.00' }, { ledgerId: bank, cr: '38000.00' }], 'Workshop rent');
  await V('payment', d(21), [{ ledgerId: power, dr: (9400 + i * 310).toFixed(2) }, { ledgerId: bank, cr: (9400 + i * 310).toFixed(2) }]);
  if (i < 7) await post('/gst/set-off', { date: `2026-${m}-${['04', '06', '09', '11'].includes(m) ? 30 : 31}`, gstRegistrationId: guj }).catch(() => undefined);
}
await V('receipt', '2026-09-30', [{ ledgerId: bank, dr: '6250.00' }, { ledgerId: interest, cr: '6250.00' }]);
await V('payment', '2026-06-06', [{ ledgerId: freight, dr: '2400.00' }, { ledgerId: bank, cr: '2400.00' }]);
await sell('2026-11-22', shah, [{ ledgerId: sales, amount: '15000.00', description: 'Design and CAD fees', hsn: '9983', gstRate: '18' }], { gstRegistrationId: mum });
// A bank statement up to 15 Nov: book entries clear a day or two later, plus monthly charges the books don't have yet.
const book = await call('GET', `${B}/ledgers/${bank}/statement?from=2026-04-01&to=2026-11-15`);
const later = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const st = book.rows.map((r, i) => ({ date: later(r.date, i % 3), description: r.particulars, ref: '', amount: r.dr ? r.dr : '-' + r.cr }))
  .filter((l) => l.date <= '2026-11-15');
for (const m of ['04', '05', '06', '07', '08', '09', '10']) st.push({ date: `2026-${m}-28`, description: 'Account maintenance charges incl GST', ref: '', amount: '-590.00' });
st.sort((x, y) => x.date.localeCompare(y.date));
let paise = 540000000n; // opening 54,00,000.00
for (const l of st) { paise += BigInt(l.amount.replace('.', '')); l.balance = `${paise / 100n}.${String(paise % 100n).padStart(2, '0')}`; }
await post(`/bank/${bank}/statement`, { lines: st });
const rec = await call('GET', `${B}/bank/${bank}`);
await post(`/bank/${bank}/match`, { matches: rec.suggestions.map((x) => ({ lineId: x.lineId, entryIds: [x.entryId] })) });
const bad = (await call('GET', `${B}/reports/health`)).filter((c) => !c.ok);
console.log(bad.length ? JSON.stringify(bad, null, 1) : 'Sample company ready. Every books-health check agrees.');
