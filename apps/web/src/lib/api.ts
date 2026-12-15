export interface Tenant {
  id: string;
  slug: string;
  name: string;
}

export interface HealthResponse {
  status: string;
  database: string;
  aiService: {
    status: string;
    provider?: string;
    embedding_dim?: number;
  };
}

export interface DocumentItem {
  id: string;
  tenant_id: string;
  filename: string;
  file_size_bytes: string | number;
  status: "queued" | "processing" | "ready" | "failed";
  page_count: number;
  chunk_count: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface Citation {
  citation_index: number;
  chunk_id: string;
  document_id: string;
  filename: string;
  page_number: number;
  excerpt: string;
  similarity: number;
}

export interface RagMetrics {
  embeddingMs: number;
  retrievalMs: number;
  generationMs: number;
  totalMs: number;
}

export interface RagAskResponse {
  tenant: Tenant;
  question: string;
  answer: string;
  grounded: boolean;
  provider: string;
  citations: Citation[];
  retrievedCount: number;
  metrics: RagMetrics;
}

async function parseJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.message) {
        message = Array.isArray(body.message)
          ? body.message.join(", ")
          : String(body.message);
      }
    } catch {
      const text = await res.text().catch(() => "");
      if (text) message = text;
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health", { cache: "no-store" });
  return parseJson<HealthResponse>(res);
}

export async function fetchTenants(): Promise<Tenant[]> {
  const res = await fetch("/api/tenants", { cache: "no-store" });
  const data = await parseJson<{ tenants: Tenant[] }>(res);
  return data.tenants;
}

export async function fetchDocuments(tenantSlug: string): Promise<DocumentItem[]> {
  const res = await fetch("/api/documents", {
    headers: { "X-Tenant-Id": tenantSlug },
    cache: "no-store",
  });
  const data = await parseJson<{ documents: DocumentItem[] }>(res);
  return data.documents;
}

export async function uploadDocument(
  tenantSlug: string,
  file: File,
): Promise<{ document: DocumentItem; jobId: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/documents/upload", {
    method: "POST",
    headers: { "X-Tenant-Id": tenantSlug },
    body: form,
  });
  return parseJson<{ document: DocumentItem; jobId: string }>(res);
}

export async function deleteDocument(
  tenantSlug: string,
  documentId: string,
): Promise<void> {
  const res = await fetch(`/api/documents/${documentId}`, {
    method: "DELETE",
    headers: { "X-Tenant-Id": tenantSlug },
  });
  await parseJson<{ deleted: true }>(res);
}

export async function askQuestion(
  tenantSlug: string,
  payload: { question: string; topK: number; documentIds?: string[] },
): Promise<RagAskResponse> {
  const res = await fetch("/api/rag/ask", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Tenant-Id": tenantSlug,
    },
    body: JSON.stringify(payload),
  });
  return parseJson<RagAskResponse>(res);
}
