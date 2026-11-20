import { Body, Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { Kysely, sql, Transaction } from 'kysely';
import { AppError } from '../common/app-error';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { Ctx, Public, RequestCtx } from './current';
import { PERMISSIONS } from './permissions';
import { hashToken } from './session.guard';

export const str = (b: any, k: string, max = 200): string => {
  const v = b?.[k];
  if (typeof v !== 'string' || !v.trim()) throw new AppError('BAD_REQUEST', `${k} is required.`, 400, k);
  if (v.trim().length > max) throw new AppError('BAD_REQUEST', `${k} is too long.`, 400, k);
  return v.trim();
};
export const emailOf = (b: any): string => {
  const e = str(b, 'email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new AppError('INVALID_EMAIL', 'Enter a valid email address.', 400, 'email');
  return e;
};
export const checkPassword = (b: any): string => {
  const p = b?.password;
  if (typeof p === 'string' && p.length > 1024) throw new AppError('BAD_REQUEST', 'Use at most 1024 characters.', 400, 'password');
  if (typeof p !== 'string' || p.length < 10) throw new AppError('WEAK_PASSWORD', 'Use at least 10 characters.', 400, 'password');
  return p;
};
export const emailTaken = () => new AppError('EMAIL_TAKEN', 'An account with this email already exists.', 409, 'email');
export const isUnique = (e: any) => e?.code === '23505';

const INVALID = () => new AppError('INVALID_LOGIN', 'Email or password is wrong.', 401);
const ttlHours = () => Number(process.env.SESSION_TTL_HOURS ?? 12);
// Verified against when the email is unknown, so both failures cost the same.
const dummyHash = argon2.hash('dummy-password');

/** Inserts a session inside an org-scoped tx; returns the raw token. */
async function newSession(tx: Transaction<DB>, orgId: string, userId: string) {
  const token = randomBytes(32).toString('base64url');
  await tx.insertInto('sessions').values({
    org_id: orgId, user_id: userId, token_hash: hashToken(token),
    expires_at: new Date(Date.now() + ttlHours() * 3600e3),
  }).execute();
  return token;
}

@Controller()
export class AuthController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Public() @Post('auth/signup')
  async signup(@Body() b: any) {
    const orgName = str(b, 'orgName'), name = str(b, 'name'), email = emailOf(b);
    const password = checkPassword(b);
    const hash = await argon2.hash(password, { type: argon2.argon2id });
    try {
      const token = await this.db.transaction().execute(async (tx) => {
        const { rows } = await sql<{ id: string }>`select auth_create_org(${orgName}) as id`.execute(tx);
        const orgId = rows[0].id;
        await sql`select set_config('app.org_id', ${orgId}, true)`.execute(tx);
        const u = await tx.insertInto('users')
          .values({ org_id: orgId, name, email, password_hash: hash, is_org_owner: true })
          .returning('id').executeTakeFirstOrThrow();
        return newSession(tx, orgId, u.id);
      });
      return { token };
    } catch (e) {
      throw isUnique(e) ? emailTaken() : e;
    }
  }

  @Public() @Post('auth/login')
  async login(@Body() b: any) {
    const email = typeof b?.email === 'string' ? b.email.trim() : '';
    const password = typeof b?.password === 'string' ? b.password.slice(0, 1024) : '';
    const { rows } = await sql<{ id: string; org_id: string; password_hash: string; status: string }>`
      select * from auth_find_user(${email})`.execute(this.db);
    const u = rows[0];
    const ok = await argon2.verify(u?.password_hash ?? (await dummyHash), password).catch(() => false);
    if (!u || !ok || u.status !== 'active') throw INVALID();
    return { token: await withOrgTx(this.db, u.org_id, (tx) => newSession(tx, u.org_id, u.id)) };
  }

  @Post('auth/logout') @HttpCode(204)
  async logout(@Ctx() ctx: RequestCtx) {
    await withOrgTx(this.db, ctx.orgId, (tx) => tx.deleteFrom('sessions').where('id', '=', ctx.sessionId).execute());
  }

  @Get('me')
  async me(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const u = await tx.selectFrom('users').select(['id', 'name', 'email', 'org_id'])
        .where('id', '=', ctx.userId).executeTakeFirstOrThrow();
      const cs = await tx.selectFrom('memberships as m')
        .innerJoin('companies as c', (j) => j.onRef('c.id', '=', 'm.company_id').onRef('c.org_id', '=', 'm.org_id'))
        .select(['c.id', 'c.name', 'm.role']).where('m.user_id', '=', ctx.userId).orderBy('c.name').execute();
      return {
        id: u.id, name: u.name, email: u.email, orgId: u.org_id,
        companies: cs.map((c) => ({ ...c, permissions: PERMISSIONS[c.role] })),
      };
    });
  }
}
