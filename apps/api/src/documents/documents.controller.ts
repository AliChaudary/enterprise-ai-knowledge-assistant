import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentTenant } from '../common/tenancy/tenant.decorator';
import { TenantContext, TenantGuard } from '../common/tenancy/tenant.guard';
import { DocumentsService } from './documents.service';
import { DocumentRecord } from './documents.types';

@Controller('documents')
@UseGuards(TenantGuard)
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Post('upload')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 25 * 1024 * 1024 },
    }),
  )
  async upload(
    @CurrentTenant() tenant: TenantContext,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<{ document: DocumentRecord; jobId: string; tenant: TenantContext }> {
    const result = await this.documentsService.uploadAndEnqueue(tenant.id, file);
    return { ...result, tenant };
  }

  @Get()
  async list(
    @CurrentTenant() tenant: TenantContext,
  ): Promise<{ tenant: TenantContext; documents: DocumentRecord[] }> {
    const documents = await this.documentsService.listByTenant(tenant.id);
    return { tenant, documents };
  }

  @Get(':id')
  async getOne(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<{ document: DocumentRecord }> {
    const document = await this.documentsService.getById(tenant.id, id);
    return { document };
  }

  @Delete(':id')
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<{ deleted: true; id: string }> {
    return this.documentsService.deleteById(tenant.id, id);
  }
}
