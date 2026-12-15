import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { TenantContext, TenantRequest } from './tenant.guard';

export const CurrentTenant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): TenantContext => {
    const request = ctx.switchToHttp().getRequest<TenantRequest>();
    if (!request.tenant) {
      throw new Error('CurrentTenant used without TenantGuard');
    }
    return request.tenant;
  },
);
