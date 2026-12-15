import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { DatabaseService } from '../common/database/database.service';
import {
  DocumentRecord,
  INGESTION_QUEUE,
  IngestionJobPayload,
} from './documents.types';

const PDF_MAGIC_HEADER = '%PDF-';

@Injectable()
export class DocumentsService {
  private readonly uploadDir: string;

  constructor(
    private readonly db: DatabaseService,
    private readonly configService: ConfigService,
    @InjectQueue(INGESTION_QUEUE)
    private readonly ingestionQueue: Queue<IngestionJobPayload>,
  ) {
    this.uploadDir =
      this.configService.get<string>('UPLOAD_DIR') ??
      path.resolve(process.cwd(), '../../uploads');
  }

  async uploadAndEnqueue(
    tenantId: string,
    file: Express.Multer.File,
  ): Promise<{ document: DocumentRecord; jobId: string }> {
    if (!file) {
      throw new BadRequestException('A PDF file is required in the "file" field.');
    }

    const originalName = path.basename(file.originalname || 'document.pdf');
    if (!originalName.toLowerCase().endsWith('.pdf')) {
      throw new BadRequestException('Only .pdf files are supported.');
    }

    // Verify PDF magic bytes so renamed non-PDF files are rejected early
    const header = file.buffer.subarray(0, 5).toString('ascii');
    if (header !== PDF_MAGIC_HEADER) {
      throw new BadRequestException(
        'Invalid PDF file: missing %PDF- header signature.',
      );
    }

    const documentId = randomUUID();
    const tenantDir = path.join(this.uploadDir, tenantId);
    await fs.mkdir(tenantDir, { recursive: true });
    const storagePath = path.join(tenantDir, `${documentId}.pdf`);
    await fs.writeFile(storagePath, file.buffer);

    const inserted = await this.db.query<DocumentRecord>(
      `INSERT INTO documents (id, tenant_id, filename, storage_path, file_size_bytes, status)
       VALUES ($1, $2, $3, $4, $5, 'queued')
       RETURNING *`,
      [documentId, tenantId, originalName, storagePath, file.size],
    );
    const document = inserted.rows[0];

    const job = await this.ingestionQueue.add(
      'ingest-pdf',
      {
        documentId: document.id,
        tenantId,
        filename: originalName,
        storagePath,
      },
      {
        jobId: `ingest-${document.id}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    );

    return {
      document,
      jobId: String(job.id ?? document.id),
    };
  }

  async listByTenant(tenantId: string): Promise<DocumentRecord[]> {
    const result = await this.db.query<DocumentRecord>(
      `SELECT id, tenant_id, filename, storage_path, file_size_bytes,
              status, page_count, chunk_count, error_message, created_at, updated_at
       FROM documents
       WHERE tenant_id = $1
       ORDER BY created_at DESC`,
      [tenantId],
    );
    return result.rows;
  }

  async getById(tenantId: string, documentId: string): Promise<DocumentRecord> {
    const result = await this.db.query<DocumentRecord>(
      `SELECT id, tenant_id, filename, storage_path, file_size_bytes,
              status, page_count, chunk_count, error_message, created_at, updated_at
       FROM documents
       WHERE id = $1 AND tenant_id = $2
       LIMIT 1`,
      [documentId, tenantId],
    );
    const doc = result.rows[0];
    if (!doc) {
      throw new NotFoundException(`Document "${documentId}" not found.`);
    }
    return doc;
  }

  async deleteById(tenantId: string, documentId: string): Promise<{ deleted: true; id: string }> {
    const result = await this.db.query<{ id: string; storage_path: string }>(
      `DELETE FROM documents
       WHERE id = $1 AND tenant_id = $2
       RETURNING id, storage_path`,
      [documentId, tenantId],
    );
    const removed = result.rows[0];
    if (!removed) {
      throw new NotFoundException(`Document "${documentId}" not found.`);
    }

    await fs.unlink(removed.storage_path).catch(() => undefined);
    return { deleted: true, id: removed.id };
  }
}
