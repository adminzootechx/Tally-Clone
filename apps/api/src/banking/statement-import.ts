import { balanceBreak, lineKeys, newLines } from '@bahi/shared';
import { createHash } from 'crypto';
import { sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import type { RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import type { DB } from '../db/database';

export type ImportLine = { date: string; description: string; ref: string; amount: string; balance: string | null };

/** Adds statement lines to a bank account, oldest first, leaving out those it already has. One path for uploads and email. */
export async function importLines(tx: Transaction<DB>, ctx: Pick<RequestCtx, 'orgId' | 'ip'> & { userId: string | null }, companyId: string, ledgerId: string, lines: ImportLine[], via?: string) {
  for (let i = 1; i < lines.length; i++) if (lines[i].date < lines[i - 1].date) throw new AppError('STATEMENT_ORDER', 'Send statement lines oldest first.', 400, 'lines');
  const at = balanceBreak(lines);
  if (at >= 0) throw new AppError('STATEMENT_BALANCE', `Line ${at + 1}: the balance doesn't follow from the line before.`, 400, 'lines');
  // One import at a time for an account, so two can't both add the same line.
  await tx.selectFrom('ledgers').select('id').where('id', '=', ledgerId).forNoKeyUpdate().execute();
  const keyed = lineKeys(lines).map((k, i) => ({ ...lines[i], key: createHash('sha256').update(k).digest() }));
  const { rows: had } = await sql<{ date: string; amount: string; balance: string | null }>`
    select to_char(txn_date, 'YYYY-MM-DD') as date, amount::text as amount, balance::text as balance from bank_statement_lines
    where company_id = ${companyId} and ledger_id = ${ledgerId} and txn_date between ${lines[0].date}::date and ${lines[lines.length - 1].date}::date`.execute(tx);
  const fresh = newLines(keyed, had);
  let added = 0;
  for (let i = 0; i < fresh.length; i += 1000) {
    added += (await tx.insertInto('bank_statement_lines').values(fresh.slice(i, i + 1000).map((l) => ({
      org_id: ctx.orgId, company_id: companyId, ledger_id: ledgerId, txn_date: l.date, description: l.description || null, ref: l.ref || null,
      amount: l.amount, balance: l.balance, line_key: l.key, imported_by: ctx.userId,
    }))).onConflict((oc) => oc.columns(['ledger_id', 'line_key']).doNothing()).returning('id').execute()).length;
  }
  if (added) {
    // With no user, the change came from the daily email job.
    await recordEdit(tx, ctx as RequestCtx, { companyId, entity: 'bank', entityId: ledgerId, action: 'create', after: { statementLines: added, from: lines[0].date, to: lines[lines.length - 1].date, ...(via ? { via } : {}) } });
  }
  return { added, skipped: lines.length - added };
}
