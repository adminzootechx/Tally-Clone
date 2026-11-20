import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission, Role } from './permissions';

export interface RequestCtx {
  userId: string;
  orgId: string;
  sessionId: string;
  /** Set only on routes with a :companyId param. */
  companyId?: string;
  role?: Role;
  ip?: string;
}

export const Ctx = createParamDecorator(
  (_: unknown, c: ExecutionContext): RequestCtx => c.switchToHttp().getRequest().ctx,
);
export const Public = () => SetMetadata('public', true);
/** Any-of: the caller needs at least one of the given permissions. */
export const Requires = (...p: Permission[]) => SetMetadata('requires', p);
