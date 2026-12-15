import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Request } from 'express';
import { DatabaseService } from '../database/database.service';

export interface TenantContext {
  id: string;
  slug: string;
  name: string;
}

export interface TenantRequest extends Request {
  tenant?: TenantContext;
}

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<TenantRequest>();
    const rawHeader = req.headers['x-tenant-id'];
    const tenantIdentifier = Array.isArray(rawHeader)
      ? rawHeader[0]?.trim()
      : rawHeader?.trim();

    if (!tenantIdentifier) {
      throw new BadRequestException(
        'Missing required X-Tenant-Id header (tenant UUID or slug).',
      );
    }

    const result = await this.db.query<TenantContext>(
      `SELECT id, slug, name
       FROM tenants
       WHERE id::text = $1 OR slug = $1
       LIMIT 1`,
      [tenantIdentifier],
    );

    const tenant = result.rows[0];
    if (!tenant) {
      throw new ForbiddenException(`Unknown tenant: "${tenantIdentifier}"`);
    }

    req.tenant = tenant;
    return true;
  }
}
