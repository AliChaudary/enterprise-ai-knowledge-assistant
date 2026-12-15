# Enterprise AI Knowledge Assistant

[![CI](https://github.com/AliChaudary/enterprise-ai-knowledge-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/AliChaudary/enterprise-ai-knowledge-assistant/actions/workflows/ci.yml)

A production-style, multi-tenant **Retrieval-Augmented Generation (RAG)** platform for enterprise PDF question-answering with asynchronous ingestion, tenant-scoped `pgvector` retrieval, hallucination guardrails, and clickable page-level source citations.

---

## Architecture

```text
  ┌─────────────────────────┐
  │    Next.js Web App      │  Tenant switcher, PDF upload + live status polling,
  │  (App Router, Port 3000)│  grounded Q&A thread with clickable [1] citations
  └───────────┬─────────────┘
              │  Same-origin /api/* rewrite proxy (X-Tenant-Id)
              ▼
  ┌─────────────────────────┐          ┌───────────────────────────────┐
  │     NestJS Core API     │─────────►│   PostgreSQL 16 + pgvector    │
  │  (TypeScript, Port 3001)│          │ tenants, documents,           │
  │  • TenantGuard          │          │ document_chunks (vector(768)) │
  │  • Documents & RAG API  │          │ + HNSW cosine index           │
  └─────┬─────────────┬─────┘          └───────────────▲───────────────┘
        │ Enqueue     │ Embed / Answer                 │ Atomic TX write
        ▼             ▼                                │
  ┌───────────┐   ┌───────────────────────────┐        │
  │   Redis   │   │  Python / FastAPI Service │        │
  │  + BullMQ │──►│        (Port 8000)        │────────┘
  │  Workers  │   │ • Page-aware PDF parsing  │
  └───────────┘   │ • Overlapping chunker     │
                  │ • 768-dim embeddings      │
                  │ • Grounded RAG synthesis  │
                  └───────────────────────────┘
```

### Why This Stack?
- **Next.js (App Router, TypeScript):** Delivers the multi-tenant workspace UI and proxies `/api/*` requests to NestJS for clean same-origin networking.
- **NestJS (TypeScript):** Owns multi-tenant authorization (`TenantGuard`), PDF magic-byte validation, transactional Postgres writes, and tenant-scoped vector queries.
- **Redis + BullMQ:** Decouples heavy PDF parsing/embedding from HTTP uploads (`202 Accepted`), providing exponential-backoff retries and idempotent job processing.
- **Python + FastAPI:** Isolates NLP/AI workloads (`pypdf` extraction, sentence-aware overlapping chunking, provider-agnostic embeddings, and citation-enforced RAG prompting).
- **PostgreSQL + `pgvector`:** Stores relational metadata and 768-dim embeddings in one transactional database with HNSW cosine indexing (`<=>`) and strict `tenant_id` filtering.
- **Docker & Docker Compose:** Reproducible multi-service deployment for the entire 5-container stack.

---

## Key Features
- **Multi-Tenant Isolation:** Every request requires a validated `X-Tenant-Id` header; `tenant_id` is denormalized onto `document_chunks` and enforced at the SQL layer before any context reaches the LLM.
- **Asynchronous PDF Ingestion:** Uploads validate `%PDF-` magic headers, return `202 Accepted`, and process asynchronously via BullMQ with transactional idempotency on retries.
- **Provider-Agnostic 768-Dim Embeddings & RAG:** Switch cleanly between `local` (zero-cost deterministic fallback), `openai` (`text-embedding-3-small` + `gpt-4o-mini`), and `gemini` (`text-embedding-004` + `gemini-2.5-flash`) via `.env` without changing the `vector(768)` schema.
- **Verifiable Citations & Hallucination Guardrails:** Preserves 1-based page numbers during chunking, enforces inline `[1]`, `[2]` citations linked to exact document excerpts, and refuses to answer when tenant evidence is insufficient.
- **Observability:** Returns per-stage latency breakdowns (`embeddingMs`, `retrievalMs`, `generationMs`, `totalMs`) on every query.

---

## Quick Start

### Option A: Full Stack with Docker Compose
```bash
cp .env.example .env
docker compose up --build -d
```
- Web UI: `http://localhost:3000`
- Core API: `http://localhost:3001/api/health`
- AI Service Docs (OpenAPI): `http://localhost:8000/docs`

### Option B: Local Development (Infra in Docker, Services Native)
```bash
# 1. Start PostgreSQL (pgvector) and Redis
cp .env.example .env
docker compose up -d --wait postgres redis

# 2. Start Python / FastAPI AI Service (Terminal 1)
cd services/ai-service
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --port 8000

# 3. Start NestJS Core API + BullMQ Worker (Terminal 2)
cd apps/api
npm install && npm run start:dev

# 4. Start Next.js Frontend (Terminal 3)
cd apps/web
npm install && npm run dev
```

### Switching AI Providers
Update `.env` and restart the AI service:
```env
# Local zero-cost mode (default)
AI_PROVIDER=local

# Or OpenAI
AI_PROVIDER=openai
OPENAI_API_KEY=sk-...

# Or Google Gemini
AI_PROVIDER=gemini
GEMINI_API_KEY=...
```

---

## API Reference (NestJS Core API)

| Method | Endpoint | Headers | Description |
|---|---|---|---|
| `GET` | `/api/health` | — | Checks PostgreSQL and FastAPI AI service status |
| `GET` | `/api/tenants` | — | Lists available tenants (`acme-corp`, `globex-inc`) |
| `POST` | `/api/documents/upload` | `X-Tenant-Id` | Uploads PDF (`multipart/form-data`), enqueues BullMQ job (`202 Accepted`) |
| `GET` | `/api/documents` | `X-Tenant-Id` | Lists tenant-scoped documents and ingestion statuses |
| `GET` | `/api/documents/:id` | `X-Tenant-Id` | Returns status/metadata for a single tenant document |
| `DELETE` | `/api/documents/:id` | `X-Tenant-Id` | Deletes a tenant document and cascades chunk deletion |
| `POST` | `/api/rag/ask` | `X-Tenant-Id` | Embeds query, runs tenant-scoped `pgvector` search, returns grounded answer + citations |

---

## Running Tests & Verification

```bash
# Python / FastAPI unit & integration tests
cd services/ai-service && .venv/bin/pytest -v

# Full-stack end-to-end verification (security, BullMQ ingestion, citations, tenant isolation)
services/ai-service/.venv/bin/python3 scripts/verify-e2e.py
```

---

## Project Layout
```text
enterprise-ai-knowledge-assistant/
├── docker-compose.yml            # 5-service containerized stack
├── .env.example                  # Provider & infrastructure configuration
├── infra/postgres/init.sql       # Multi-tenant schema + HNSW pgvector index
├── services/ai-service/          # Python/FastAPI PDF, chunking, embeddings & RAG service
├── apps/api/                     # NestJS REST API, TenantGuard, BullMQ producer & worker
├── apps/web/                     # Next.js App Router enterprise UI
└── scripts/verify-e2e.py         # Automated end-to-end & tenant-isolation verification
```
