import { Controller, Get } from '@nestjs/common';
import { AiClientService } from './common/ai-client/ai-client.service';
import { DatabaseService } from './common/database/database.service';

@Controller('health')
export class AppController {
  constructor(
    private readonly db: DatabaseService,
    private readonly aiClient: AiClientService,
  ) {}

  @Get()
  async health(): Promise<{
    status: string;
    database: string;
    aiService: { status: string; provider?: string; embedding_dim?: number };
  }> {
    await this.db.query('SELECT 1');

    let aiService: { status: string; provider?: string; embedding_dim?: number };
    try {
      aiService = await this.aiClient.health();
    } catch {
      aiService = { status: 'unreachable' };
    }

    return {
      status: aiService.status === 'ok' ? 'ok' : 'degraded',
      database: 'ok',
      aiService,
    };
  }
}
