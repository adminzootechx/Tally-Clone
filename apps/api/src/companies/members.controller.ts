import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import * as argon2 from 'argon2';
import { Kysely, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { checkPassword, emailTaken } from '../auth/auth.controller';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { Role, ROLES } from '../auth/permissions';
import { AppError } from '../common/app-error';
import { emailOf, isUnique, str, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';

const role = (b: any): Role => {
  if (!ROLES.includes(b?.role)) throw new AppError('BAD_REQUEST', 'Choose a valid role.', 400, 'role');
  return b.role;
};

const forbidden = () => new AppError('FORBIDDEN', "You don't have access to do this.", 403);
const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);

/**
 * Locks the target's membership and the company's owner rows. Only owners may touch owners or grant
 * the owner role; the last owner can't be demoted or removed. `next` is the new role (undefined = removal).
 */
async function guardTarget(tx: Transaction<DB>, ctx: RequestCtx, userId: string, next?: Role): Promise<Role> {
  if (!UUID.test(userId)) throw notFound();
  const t = await tx.selectFrom('memberships').select('role')
    .where('company_id', '=', ctx.companyId!).where('user_id', '=', userId).forUpdate().executeTakeFirst();
  if (!t) throw notFound();
  if (ctx.role !== 'owner' && (t.role === 'owner' || next === 'owner')) throw forbidden();
  if (t.role === 'owner' && next !== 'owner') {
    const owners = await tx.selectFrom('memberships').select('user_id')
      .where('company_id', '=', ctx.companyId!).where('role', '=', 'owner').forUpdate().execute();
    if (owners.length === 1) throw new AppError('LAST_OWNER', 'A company needs at least one owner.', 409);
  }
  return t.role;
}

@Controller('companies/:companyId/members')
export class MembersController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Post() @Requires('users.manage')
  async create(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const email = emailOf(b), name = str(b, 'name'), r = role(b);
    if (r === 'owner' && ctx.role !== 'owner') throw forbidden();
    const hash = await argon2.hash(checkPassword(b), { type: argon2.argon2id });
    try {
      return await withOrgTx(this.db, ctx.orgId, async (tx) => {
        // RLS scopes this to our org: a hit is a same-org user (reused); a miss then unique violation = another org.
        let u = await tx.selectFrom('users').select('id').where('email', '=', email).executeTakeFirst();
        u ??= await tx.insertInto('users').values({ org_id: ctx.orgId, name, email, password_hash: hash })
          .returning('id').executeTakeFirstOrThrow();
        try {
          await tx.insertInto('memberships')
            .values({ org_id: ctx.orgId, user_id: u.id, company_id: ctx.companyId!, role: r }).execute();
        } catch (e) {
          if (isUnique(e)) throw new AppError('ALREADY_MEMBER', 'This user is already a member of this company.', 409, 'email');
          throw e;
        }
        await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'membership', entityId: u.id, action: 'create', after: { userId: u.id, email, role: r } });
        return { userId: u.id, email, role: r };
      });
    } catch (e) {
      throw isUnique(e) ? emailTaken() : e;
    }
  }

  @Get() @Requires('users.manage')
  list(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, (tx) =>
      tx.selectFrom('memberships as m')
        .innerJoin('users as u', (j) => j.onRef('u.id', '=', 'm.user_id').onRef('u.org_id', '=', 'm.org_id'))
        .select(['u.id as userId', 'u.name', 'u.email', 'm.role'])
        .where('m.company_id', '=', ctx.companyId!).orderBy('u.name').orderBy('u.email').execute());
  }

  @Patch(':userId') @Requires('users.manage')
  async patch(@Ctx() ctx: RequestCtx, @Param('userId') userId: string, @Body() b: any) {
    const r = role(b);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const was = await guardTarget(tx, ctx, userId, r);
      const res = await tx.updateTable('memberships').set({ role: r })
        .where('company_id', '=', ctx.companyId!).where('user_id', '=', userId).executeTakeFirst();
      if (!res.numUpdatedRows) throw new AppError('NOT_FOUND', 'Not found.', 404);
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'membership', entityId: userId, action: 'alter', before: { userId, role: was }, after: { userId, role: r } });
      return { userId, role: r };
    });
  }

  @Delete(':userId') @HttpCode(204) @Requires('users.manage')
  async remove(@Ctx() ctx: RequestCtx, @Param('userId') userId: string) {
    await withOrgTx(this.db, ctx.orgId, async (tx) => {
      const was = await guardTarget(tx, ctx, userId);
      const res = await tx.deleteFrom('memberships')
        .where('company_id', '=', ctx.companyId!).where('user_id', '=', userId).executeTakeFirst();
      if (!res.numDeletedRows) throw new AppError('NOT_FOUND', 'Not found.', 404);
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'membership', entityId: userId, action: 'delete', before: { userId, role: was } });
    });
  }
}
