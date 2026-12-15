import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { Kysely, sql } from 'kysely';
import { AppError } from '../common/app-error';
import { unseal } from '../common/secret';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { MailSource } from './mail-source';
import { readStatementFile, StatementProblem } from './statement-file';
import { importLines } from './statement-import';

/** Does `from` match one of the allowed addresses or domains (a domain covers its subdomains)? */
export const allowed = (from: string, senders: string[]) => senders.some((s) => (s.includes('@') ? from === s : from.endsWith('@' + s) || from.endsWith('.' + s)));

/** The daily job: finds bank statements in the mailbox and adds their lines to the right account, ready to be matched. */
@Injectable()
export class StatementMailService {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly source: MailSource) {}

  /** The whole mailbox, or only one company's emails when a person asks; others' are left for the daily run. */
  async run(companyId?: string) {
    const out = { checked: 0, imported: 0, attention: 0 };
    if (!this.source.address()) return { ...out, configured: false };
    await this.source.each(async ({ raw }) => {
      try {
        const r = await this.handle(raw, companyId);
        if (r === 'other') return false;
        if (r !== 'unknown' && r !== 'seen') { out.checked++; out[r]++; }
        return true;
      } catch (e) {
        console.error('statement email failed', (e as Error).message); // stays unread, so the next run tries again
        return false;
      }
    }, 60, Date.now() + 40_000);
    return { ...out, configured: true };
  }

  async handle(raw: Buffer, onlyCompany?: string): Promise<'imported' | 'attention' | 'unknown' | 'other' | 'seen'> {
    const { simpleParser } = await import('mailparser');
    const mail = await simpleParser(raw, { skipTextToHtml: true, skipImageLinks: true });
    // Forwarding keeps the bank's own To line; the private address is in one of the delivery headers.
    const heads = mail.headerLines.filter((h) => ['delivered-to', 'x-original-to', 'x-forwarded-to', 'envelope-to', 'to', 'cc'].includes(h.key)).map((h) => h.line.toLowerCase()).join('\n');
    const [local, domain] = this.source.address()!.split('@');
    const token = [...heads.matchAll(/([^\s<>,;:"]+)\+([a-z0-9]{24})@([^\s<>,;"]+)/g)].find((m) => m[1] === local && m[3] === domain)?.[2];
    if (!token) return 'unknown';
    const { rows: [owner] } = await sql<{ feed_id: string; org_id: string; company_id: string }>`select * from bank_feed_owner(${token})`.execute(this.db);
    if (!owner) return 'unknown';
    if (onlyCompany && owner.company_id !== onlyCompany) return 'other';

    return withOrgTx(this.db, owner.org_id, async (tx) => {
      const feed = await tx.selectFrom('bank_feeds as f').innerJoin('ledgers as l', 'l.id', 'f.ledger_id')
        .select(['f.id', 'f.ledger_id', 'f.senders', 'f.file_password', 'l.bank_account_no_last4 as last4']).where('f.id', '=', owner.feed_id).executeTakeFirstOrThrow();
      const from = mail.from?.value[0]?.address?.toLowerCase() ?? '', subject = (mail.subject ?? '').slice(0, 300);
      const messageId = (mail.messageId ?? createHash('sha256').update(raw).digest('hex')).slice(0, 500);
      const log = await tx.insertInto('bank_mails').values({
        org_id: owner.org_id, company_id: owner.company_id, feed_id: feed.id, message_id: messageId, sender: from.slice(0, 300), subject,
        received_at: mail.date ?? new Date(), outcome: 'attention', detail: '',
      }).onConflict((oc) => oc.columns(['feed_id', 'message_id']).doNothing()).returning('id').executeTakeFirst();
      if (!log) return 'seen';

      let added = 0, skipped = 0, read = 0;
      const problems: string[] = [];
      const files = mail.attachments.filter((a) => /\.(pdf|xlsx?|csv|txt)$/i.test(a.filename ?? '') || /pdf|csv|spreadsheet|ms-excel/.test(a.contentType));
      const checks = String(mail.headers.get('authentication-results') ?? '');
      if (from === 'forwarding-noreply@google.com') {
        const code = /\b\d{6,12}\b/.exec(`${subject} ${mail.text ?? ''}`)?.[0];
        problems.push(`Gmail is asking to confirm the forwarding address.${code ? ` Enter this code in Gmail's forwarding settings: ${code}` : ''}`);
      } else if (!allowed(from, feed.senders)) problems.push(`It came from ${from || 'an unknown sender'}, which is not on this account's list of bank senders.`);
      else if (checks && !/(dkim|dmarc|spf)=pass/i.test(checks)) problems.push(`The mailbox could not confirm that this email really came from ${from}.`);
      else if (!files.length) problems.push('There is no statement file in this email. If it has a link, download the statement and upload it here.');
      else for (const a of files) {
        try {
          const password = feed.file_password ? unseal(feed.file_password, feed.ledger_id) : undefined;
          const r = await readStatementFile(a.content, password);
          if (feed.last4 && !`${subject} ${a.filename ?? ''} ${mail.text ?? ''} ${r.text}`.includes(feed.last4)) {
            throw new StatementProblem(`It does not mention an account ending ${feed.last4}, so it may be for another account.`);
          }
          if (r.lines.length > 5000) throw new StatementProblem('It has more than 5,000 lines. Upload a shorter period.');
          const done = await importLines(tx, { orgId: owner.org_id, userId: null }, owner.company_id, feed.ledger_id, r.lines.map(({ row: _r, ...l }) => l), 'email');
          added += done.added; skipped += done.skipped; read++;
        } catch (e) {
          if (!(e instanceof StatementProblem || e instanceof AppError)) throw e;
          problems.push(`${a.filename ?? 'File'}: ${e.message}`);
        }
      }
      const outcome = problems.length ? 'attention' as const : 'imported' as const;
      const got = read ? (added ? `${added} new lines added${skipped ? `, ${skipped} already there` : ''}.` : 'Nothing new: every line was already there.') : '';
      await tx.updateTable('bank_mails').set({ outcome, added, detail: [got, ...problems].filter(Boolean).join(' ').slice(0, 2000) }).where('id', '=', log.id).execute();
      return outcome;
    });
  }
}
