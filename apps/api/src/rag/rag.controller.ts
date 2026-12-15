import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { CurrentTenant } from '../common/tenancy/tenant.decorator';
import { TenantContext, TenantGuard } from '../common/tenancy/tenant.guard';
import { AskQuestionDto } from './dto/ask-question.dto';
import { RagAskResult, RagService } from './rag.service';

@Controller('rag')
@UseGuards(TenantGuard)
export class RagController {
  constructor(private readonly ragService: RagService) {}

  @Post('ask')
  @HttpCode(HttpStatus.OK)
  async ask(
    @CurrentTenant() tenant: TenantContext,
    @Body() dto: AskQuestionDto,
  ): Promise<RagAskResult> {
    return this.ragService.ask(tenant, dto);
  }
}
