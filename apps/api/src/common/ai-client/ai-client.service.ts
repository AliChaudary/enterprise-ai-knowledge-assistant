import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface AiExtractedChunk {
  chunk_index: number;
  page_number: number;
  content: string;
  token_count: number;
  embedding: number[];
  metadata: Record<string, unknown>;
}

export interface AiIngestPdfResponse {
  filename: string;
  page_count: number;
  chunk_count: number;
  embedding_dim: number;
  provider: string;
  chunks: AiExtractedChunk[];
}

export interface AiEmbedResponse {
  provider: string;
  embedding_dim: number;
  embeddings: number[][];
}

export interface AiRetrievedContext {
  chunk_id: string;
  document_id: string;
  filename: string;
  page_number: number;
  chunk_index: number;
  content: string;
  similarity: number;
}

export interface AiCitation {
  citation_index: number;
  chunk_id: string;
  document_id: string;
  filename: string;
  page_number: number;
  excerpt: string;
  similarity: number;
}

export interface AiRagAnswerResponse {
  answer: string;
  citations: AiCitation[];
  provider: string;
  grounded: boolean;
}

@Injectable()
export class AiClientService {
  private readonly baseUrl: string;

  constructor(private readonly configService: ConfigService) {
    this.baseUrl = (
      this.configService.get<string>('AI_SERVICE_URL') ?? 'http://localhost:8000'
    ).replace(/\/$/, '');
  }

  async health(): Promise<{ status: string; provider: string; embedding_dim: number }> {
    const res = await fetch(`${this.baseUrl}/health`);
    if (!res.ok) {
      throw new Error(`AI service health check failed (${res.status})`);
    }
    return res.json() as Promise<{ status: string; provider: string; embedding_dim: number }>;
  }

  async ingestPdf(filename: string, pdfBuffer: Buffer): Promise<AiIngestPdfResponse> {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' });
    form.append('file', blob, filename);

    const res = await fetch(`${this.baseUrl}/ingest/pdf`, {
      method: 'POST',
      body: form,
    });

    if (!res.ok) {
      const detail = await res.text();
      throw new Error(`AI service /ingest/pdf failed (${res.status}): ${detail}`);
    }

    return res.json() as Promise<AiIngestPdfResponse>;
  }

  async embedTexts(texts: string[]): Promise<AiEmbedResponse> {
    const res = await fetch(`${this.baseUrl}/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts }),
    });

    if (!res.ok) {
      const detail = await res.text();
      throw new Error(`AI service /embeddings failed (${res.status}): ${detail}`);
    }

    return res.json() as Promise<AiEmbedResponse>;
  }

  async generateRagAnswer(
    question: string,
    contexts: AiRetrievedContext[],
  ): Promise<AiRagAnswerResponse> {
    const res = await fetch(`${this.baseUrl}/rag/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, contexts }),
    });

    if (!res.ok) {
      const detail = await res.text();
      throw new Error(`AI service /rag/answer failed (${res.status}): ${detail}`);
    }

    return res.json() as Promise<AiRagAnswerResponse>;
  }
}
