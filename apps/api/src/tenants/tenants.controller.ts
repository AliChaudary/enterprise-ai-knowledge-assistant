import { Controller, Get } from '@nestjs/common';
import { DatabaseService } from '../common/database/database.service';
import { TenantContext } from '../common/tenancy/tenant.guard';

@Controller('tenants')
export class TenantsController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  async listTenants(): Promise<{ tenants: TenantContext[] }> {
    const result = await this.db.query<TenantContext>(
      `SELECT id, slug, name FROM tenants ORDER BY name ASC`,
    );
    return { tenants: result.rows };
  }
}
