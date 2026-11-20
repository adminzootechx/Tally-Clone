import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import * as argon2 from 'argon2';
import { Kysely, Transaction } from 'kysely';
import { checkPassword, emailTaken, isUnique, str } from '../auth/auth.controller';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { Role, ROLES } from '../auth/permissions';
import { AppError } from '../common/app-error';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';

const role = (b: any): Role => {
  if (!ROLES.includes(b?.role)) throw new AppError('BAD_REQUEST', 'Choose a valid role.', 400, 'role');
  return b.role;
};

/** Locks the company's owner rows; throws LAST_OWNER if `userId` is the only one. */
async function guardLastOwner(tx: Transaction<DB>, ctx: RequestCtx, userId: string) {
  const owners = await tx.selectFrom('memberships').select('user_id')
    .where('company_id', '=', ctx.companyId!).where('role', '=', 'owner').forUpdate().execute();
  if (owners.length === 1 && owners[0].user_id === userId) {
    throw new AppError('LAST_OWNER', 'A company needs at least one owner.', 409);
  }
}

@Controller('companies/:companyId/members')
export class MembersController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Post() @Requires('users.manage')
  async create(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const email = str(b, 'email').toLowerCase(), name = str(b, 'name'), r = role(b);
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
      await guardLastOwner(tx, ctx, userId);
      const res = await tx.updateTable('memberships').set({ role: r })
        .where('company_id', '=', ctx.companyId!).where('user_id', '=', userId).executeTakeFirst();
      if (!res.numUpdatedRows) throw new AppError('NOT_FOUND', 'Not found.', 404);
      return { userId, role: r };
    });
  }

  @Delete(':userId') @HttpCode(204) @Requires('users.manage')
  async remove(@Ctx() ctx: RequestCtx, @Param('userId') userId: string) {
    await withOrgTx(this.db, ctx.orgId, async (tx) => {
      await guardLastOwner(tx, ctx, userId);
      const res = await tx.deleteFrom('memberships')
        .where('company_id', '=', ctx.companyId!).where('user_id', '=', userId).executeTakeFirst();
      if (!res.numDeletedRows) throw new AppError('NOT_FOUND', 'Not found.', 404);
    });
  }
}
