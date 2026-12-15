import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { Kysely, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Public, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { canSeal, seal, unseal } from '../common/secret';
import { UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { MailSource } from './mail-source';
import { readStatementFile, StatementProblem } from './statement-file';
import { importLines } from './statement-import';
import { StatementMailService } from './statement-mail.service';

type Tx = Transaction<DB>;
const bad = (m: string, f?: string) => new AppError('BAD_REQUEST', m, 400, f);
const newToken = () => Array.from(randomBytes(24), (b) => 'abcdefghijklmnopqrstuvwxyz234567'[b & 31]).join('');
// A public mail domain would let anyone with such an address in.
const PUBLIC_MAIL = /^(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|rediffmail|proton(mail)?|aol)\./;

function senders(v: unknown): string[] {
  const list = Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim().toLowerCase().replace(/^@/, '')).filter(Boolean))] : [];
  if (!list.length || list.length > 20) throw bad("Enter the address your bank's statements come from.", 'senders');
  for (const s of list) {
    if (s.length > 200 || !/^([^\s@]+@)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s)) throw bad(`${s.slice(0, 60)} is not an email address or domain.`, 'senders');
    if (!s.includes('@') && PUBLIC_MAIL.test(s)) throw bad(`Enter a full address, not all of ${s}.`, 'senders');
  }
  return list;
}

/** Called once a day by the host's scheduler, which proves itself with CRON_SECRET. */
@Controller('jobs')
export class JobsController {
  constructor(private readonly mail: StatementMailService) {}
  @Public() @Get('bank-mail')
  run(@Headers('authorization') auth?: string) {
    const h = (s: string) => createHash('sha256').update(s).digest(), secret = process.env.CRON_SECRET;
    if (!secret || !timingSafeEqual(h(auth ?? ''), h(`Bearer ${secret}`))) throw new AppError('UNAUTHENTICATED', 'Not allowed.', 401);
    return this.mail.run();
  }
}

/** Statements by email for one bank account: its private address, who may send to it, and what arrived. */
@Controller('companies/:companyId/bank/:ledgerId')
export class StatementMailController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly source: MailSource, private readonly mail: StatementMailService) {}

  @Get('mail') @Requires('voucher.alter_any')
  view(@Ctx() ctx: RequestCtx, @Param('ledgerId') id: string) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => { await this.bank(tx, ctx, id); return this.show(tx, id); });
  }

  @Put('mail') @Requires('company.manage')
  save(@Ctx() ctx: RequestCtx, @Param('ledgerId') id: string, @Body() b: any) {
    const list = senders(b?.senders), pw = b?.password;
    if (pw !== undefined && pw !== null && (typeof pw !== 'string' || pw.length > 128)) throw bad('Enter a password of up to 128 characters.', 'password');
    if (pw && !canSeal()) throw new AppError('NOT_CONFIGURED', 'Passwords cannot be saved safely until FILEIT_SECRET_KEY is set on the server.', 503, 'password');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.bank(tx, ctx, id);
      if (!this.source.address()) throw new AppError('NOT_CONFIGURED', 'The statements mailbox is not set up on the server yet.', 503);
      const before = await tx.selectFrom('bank_feeds').select('senders').where('ledger_id', '=', id).executeTakeFirst();
      // Absent keeps the saved password; null or empty removes it.
      const password = pw === undefined ? {} : { file_password: pw ? seal(pw, id) : null };
      if (before) await tx.updateTable('bank_feeds').set({ senders: list, ...password }).where('ledger_id', '=', id).execute();
      else await tx.insertInto('bank_feeds').values({ org_id: ctx.orgId, company_id: ctx.companyId!, ledger_id: id, token: newToken(), senders: list, file_password: null, ...password }).execute();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'bank', entityId: id, action: 'alter', before: { statementMail: before?.senders ?? null }, after: { statementMail: list, ...(pw === undefined ? {} : { passwordChanged: true }) } });
      return this.show(tx, id);
    });
  }

  /** Turns it off. The address stops working for good; imported lines stay. */
  @Delete('mail') @Requires('company.manage')
  off(@Ctx() ctx: RequestCtx, @Param('ledgerId') id: string) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.bank(tx, ctx, id);
      const r = await tx.deleteFrom('bank_feeds').where('ledger_id', '=', id).returning('senders').executeTakeFirst();
      if (r) await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'bank', entityId: id, action: 'alter', before: { statementMail: r.senders }, after: { statementMail: null } });
      return this.show(tx, id);
    });
  }

  @Post('mail/check') @HttpCode(200) @Requires('voucher.alter_any')
  async check(@Ctx() ctx: RequestCtx) {
    try { return await this.mail.run(ctx.companyId!); } catch (e) {
      console.error('statement mailbox', (e as Error).message);
      throw new AppError('MAILBOX_UNAVAILABLE', "The statements mailbox can't be reached right now. Try again later.", 502);
    }
  }

  @Post('mail/:mailId/dismiss') @HttpCode(200) @Requires('voucher.alter_any')
  dismiss(@Ctx() ctx: RequestCtx, @Param('ledgerId') id: string, @Param('mailId') mailId: string) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.bank(tx, ctx, id);
      const r = UUID.test(mailId) ? await tx.updateTable('bank_mails').set({ dismissed_at: new Date() }).where('id', '=', mailId)
        .where('feed_id', 'in', (q) => q.selectFrom('bank_feeds').select('id').where('ledger_id', '=', id)).returning('id').executeTakeFirst() : undefined;
      if (!r) throw new AppError('NOT_FOUND', 'Not found.', 404);
      return r;
    });
  }

  /** Uploads a PDF, Excel or CSV statement as the file itself. A password may come in X-File-Password, or the saved one is used. */
  @Post('statement-file') @HttpCode(200) @Requires('voucher.alter_any')
  async file(@Ctx() ctx: RequestCtx, @Param('ledgerId') id: string, @Body() body: unknown, @Headers('x-file-password') typed?: string) {
    if (!Buffer.isBuffer(body) || !body.length) throw bad('Choose a PDF, Excel (.xlsx) or CSV file.', 'file');
    const saved = await withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.bank(tx, ctx, id);
      return tx.selectFrom('bank_feeds').select('file_password').where('ledger_id', '=', id).executeTakeFirst();
    });
    let password: string | undefined;
    try { password = typed ? decodeURIComponent(typed) : undefined; } catch { throw bad('That password could not be read.', 'password'); }
    if (!password && saved?.file_password) password = unseal(saved.file_password, id);
    try {
      const { lines } = await readStatementFile(body, password);
      if (lines.length > 5000) throw new StatementProblem('It has more than 5,000 lines. Upload a shorter period.');
      return await withOrgTx(this.db, ctx.orgId, (tx) => importLines(tx, ctx, ctx.companyId!, id, lines.map(({ row: _r, ...l }) => l)));
    } catch (e) {
      if (e instanceof StatementProblem) throw new AppError('STATEMENT_UNREADABLE', e.message, 400, 'file');
      throw e;
    }
  }

  private async bank(tx: Tx, ctx: RequestCtx, id: string) {
    const l = UUID.test(id) ? await tx.selectFrom('ledgers as l').innerJoin('groups as g', 'g.id', 'l.group_id').select(['l.currency'])
      .where('l.id', '=', id).where('l.company_id', '=', ctx.companyId!).where('g.behaves_as', '=', 'bank').executeTakeFirst() : undefined;
    if (!l) throw new AppError('NOT_FOUND', 'Choose a bank account.', 404);
    if (l.currency) throw new AppError('FX_STATEMENT', `Statements in ${l.currency} can't be reconciled yet.`, 409);
  }

  private async show(tx: Tx, id: string) {
    const address = this.source.address();
    const f = await tx.selectFrom('bank_feeds').select(['id', 'token', 'senders', 'file_password']).where('ledger_id', '=', id).executeTakeFirst();
    if (!f) return { available: !!address, on: false };
    const mails = await tx.selectFrom('bank_mails').select(['id', 'sender', 'subject', 'received_at as receivedAt', 'outcome', 'detail', 'dismissed_at as dismissedAt'])
      .where('feed_id', '=', f.id).orderBy('received_at', 'desc').limit(30).execute();
    return { available: !!address, on: true, address: address?.replace('@', `+${f.token}@`) ?? null, senders: f.senders, hasPassword: !!f.file_password, mails };
  }
}
