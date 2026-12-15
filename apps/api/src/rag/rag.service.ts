import { Injectable } from '@nestjs/common';
import {
  AiCitation,
  AiClientService,
  AiRetrievedContext,
} from '../common/ai-client/ai-client.service';
import { DatabaseService, toPgVector } from '../common/database/database.service';
import { TenantContext } from '../common/tenancy/tenant.guard';
import { AskQuestionDto } from './dto/ask-question.dto';

interface ChunkSearchRow {
  chunk_id: string;
  document_id: string;
  filename: string;
  page_number: number;
  chunk_index: number;
  content: string;
  similarity: number;
}

export interface RagAskResult {
  tenant: TenantContext;
  question: string;
  answer: string;
  grounded: boolean;
  provider: string;
  citations: AiCitation[];
  retrievedCount: number;
  metrics: {
    embeddingMs: number;
    retrievalMs: number;
    generationMs: number;
    totalMs: number;
  };
}

@Injectable()
export class RagService {
  constructor(
    private readonly db: DatabaseService,
    private readonly aiClient: AiClientService,
  ) {}

  async ask(tenant: TenantContext, dto: AskQuestionDto): Promise<RagAskResult> {
    const totalStart = performance.now();
    const topK = dto.topK ?? 5;

    // 1. Generate query embedding using the same 768-dim vector space as stored chunks
    const embedStart = performance.now();
    const embedResp = await this.aiClient.embedTexts([dto.question]);
    const queryVector = embedResp.embeddings[0];
    const embeddingMs = Math.round(performance.now() - embedStart);

    // 2. Tenant-scoped cosine-similarity vector search in PostgreSQL (pgvector)
    const retrievalStart = performance.now();
    const hasDocFilter = Boolean(dto.documentIds && dto.documentIds.length > 0);
    const params: unknown[] = [tenant.id, toPgVector(queryVector), topK];

    let sql = `
      SELECT
        c.id AS chunk_id,
        c.document_id,
        d.filename,
        c.page_number,
        c.chunk_index,
        c.content,
        (1 - (c.embedding <=> $2::vector))::float8 AS similarity
      FROM document_chunks c
      INNER JOIN documents d
        ON d.id = c.document_id AND d.tenant_id = c.tenant_id
      WHERE c.tenant_id = $1
        AND d.status = 'ready'
    `;

    if (hasDocFilter) {
      params.push(dto.documentIds);
      sql += ` AND c.document_id = ANY($4::uuid[])`;
    }

    sql += `
      ORDER BY c.embedding <=> $2::vector ASC
      LIMIT $3
    `;

    const searchResult = await this.db.query<ChunkSearchRow>(sql, params);
    const retrievalMs = Math.round(performance.now() - retrievalStart);

    const contexts: AiRetrievedContext[] = searchResult.rows.map((row) => ({
      chunk_id: row.chunk_id,
      document_id: row.document_id,
      filename: row.filename,
      page_number: row.page_number,
      chunk_index: row.chunk_index,
      content: row.content,
      similarity: Number(row.similarity),
    }));

    // 3. Grounded RAG synthesis with inline source citations
    const genStart = performance.now();
    const ragResp = await this.aiClient.generateRagAnswer(dto.question, contexts);
    const generationMs = Math.round(performance.now() - genStart);
    const totalMs = Math.round(performance.now() - totalStart);

    return {
      tenant,
      question: dto.question,
      answer: ragResp.answer,
      grounded: ragResp.grounded,
      provider: ragResp.provider,
      citations: ragResp.citations,
      retrievedCount: contexts.length,
      metrics: {
        embeddingMs,
        retrievalMs,
        generationMs,
        totalMs,
      },
    };
  }
}
