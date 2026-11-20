import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'crypto';
import { Kysely, sql } from 'kysely';
import { AppError } from '../common/app-error';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { PERMISSIONS, Role } from './permissions';

export const UUID =/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const hashToken = (t: string) => createHash('sha256').update(t).digest();

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly reflector: Reflector) {}

  async canActivate(c: ExecutionContext): Promise<boolean> {
    const targets = [c.getHandler(), c.getClass()];
    if (this.reflector.getAllAndOverride('public', targets)) return true;

    const req = c.switchToHttp().getRequest();
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    const unauth = () => new AppError('UNAUTHENTICATED', 'Please sign in again.', 401);
    if (!token) throw unauth();
    const { rows } = await sql<{ id: string; org_id: string; user_id: string }>`
      select * from auth_find_session(${hashToken(token)})`.execute(this.db);
    if (!rows[0]) throw unauth();
    const ctx: any = { userId: rows[0].user_id, orgId: rows[0].org_id, sessionId: rows[0].id, ip: req.ip };

    const companyId = req.params?.companyId;
    if (companyId !== undefined) {
      const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
      if (!UUID.test(companyId)) throw notFound();
      const m = await withOrgTx(this.db, ctx.orgId, (tx) =>
        tx.selectFrom('memberships').select('role')
          .where('user_id', '=', ctx.userId).where('company_id', '=', companyId).executeTakeFirst());
      if (!m) throw notFound();
      ctx.companyId = companyId;
      ctx.role = m.role;
    }

    const need = this.reflector.getAllAndOverride<string>('requires', targets);
    if (need && !(ctx.role && (PERMISSIONS[ctx.role as Role] as string[]).includes(need))) {
      throw new AppError('FORBIDDEN', "You don't have access to do this.", 403);
    }
    req.ctx = ctx;
    return true;
  }
}
