import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import * as fs from 'node:fs/promises';
import { AiClientService } from '../common/ai-client/ai-client.service';
import { DatabaseService, toPgVector } from '../common/database/database.service';
import { INGESTION_QUEUE, IngestionJobPayload } from './documents.types';

@Processor(INGESTION_QUEUE)
export class IngestionProcessor extends WorkerHost {
  private readonly logger = new Logger(IngestionProcessor.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiClient: AiClientService,
  ) {
    super();
  }

  async process(job: Job<IngestionJobPayload>): Promise<{
    documentId: string;
    pageCount: number;
    chunkCount: number;
    provider: string;
  }> {
    const { documentId, tenantId, filename, storagePath } = job.data;
    this.logger.log(
      `Processing job ${job.id} for doc=${documentId} tenant=${tenantId} file="${filename}"`,
    );

    await this.db.query(
      `UPDATE documents
       SET status = 'processing', error_message = NULL, updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2`,
      [documentId, tenantId],
    );

    try {
      const pdfBuffer = await fs.readFile(storagePath);
      const ingested = await this.aiClient.ingestPdf(filename, pdfBuffer);

      // Idempotent transactional write: clears any prior chunks before inserting
      await this.db.withTransaction(async (client) => {
        await client.query(
          `DELETE FROM document_chunks WHERE document_id = $1 AND tenant_id = $2`,
          [documentId, tenantId],
        );

        for (const chunk of ingested.chunks) {
          await client.query(
            `INSERT INTO document_chunks (
               tenant_id, document_id, chunk_index, page_number,
               content, token_count, embedding, metadata
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7::vector, $8::jsonb)`,
            [
              tenantId,
              documentId,
              chunk.chunk_index,
              chunk.page_number,
              chunk.content,
              chunk.token_count,
              toPgVector(chunk.embedding),
              JSON.stringify({
                ...chunk.metadata,
                provider: ingested.provider,
              }),
            ],
          );
        }

        await client.query(
          `UPDATE documents
           SET status = 'ready',
               page_count = $3,
               chunk_count = $4,
               error_message = NULL,
               updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2`,
          [documentId, tenantId, ingested.page_count, ingested.chunk_count],
        );
      });

      this.logger.log(
        `Completed doc=${documentId}: ${ingested.page_count} pages, ${ingested.chunk_count} chunks (${ingested.provider})`,
      );

      return {
        documentId,
        pageCount: ingested.page_count,
        chunkCount: ingested.chunk_count,
        provider: ingested.provider,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed ingestion for doc=${documentId}: ${message}`);

      await this.db.query(
        `UPDATE documents
         SET status = 'failed', error_message = $3, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [documentId, tenantId, message.slice(0, 1000)],
      );

      throw err;
    }
  }
}
