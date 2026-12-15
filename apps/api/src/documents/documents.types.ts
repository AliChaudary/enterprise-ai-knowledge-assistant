export const INGESTION_QUEUE = 'document-ingestion';

export interface IngestionJobPayload {
  documentId: string;
  tenantId: string;
  filename: string;
  storagePath: string;
}

export interface DocumentRecord {
  id: string;
  tenant_id: string;
  filename: string;
  storage_path: string;
  file_size_bytes: string | number;
  status: 'queued' | 'processing' | 'ready' | 'failed';
  page_count: number;
  chunk_count: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}
