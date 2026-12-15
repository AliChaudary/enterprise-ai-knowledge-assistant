"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  askQuestion,
  deleteDocument,
  fetchDocuments,
  fetchHealth,
  fetchTenants,
  uploadDocument,
  type DocumentItem,
  type HealthResponse,
  type RagAskResponse,
  type Tenant,
} from "@/lib/api";
import { AnswerBubble } from "./AnswerBubble";
import { DocumentSidebar } from "./DocumentSidebar";
import { HeaderBar } from "./HeaderBar";

interface ConversationTurn {
  id: string;
  question: string;
  response?: RagAskResponse;
  error?: string;
  loading?: boolean;
}

const SUGGESTED_PROMPTS: Record<
  string,
  Array<{ tag: string; text: string }>
> = {
  "acme-corp": [
    {
      tag: "Security Policy",
      text: "How often must production API keys be rotated?",
    },
    {
      tag: "Employee Benefits",
      text: "How many weeks of paid parental leave do employees receive?",
    },
    {
      tag: "Isolation Check",
      text: "What does the Globex Enterprise subscription cost?",
    },
  ],
  "globex-inc": [
    {
      tag: "Enterprise Pricing",
      text: "What does the Globex Enterprise subscription cost and what is the uptime SLA?",
    },
    {
      tag: "Compliance",
      text: "How often are SOC2 Type II audit reports delivered?",
    },
    {
      tag: "Isolation Check",
      text: "How many weeks of paid parental leave do Acme employees receive?",
    },
  ],
};

export function KnowledgeWorkspace() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [activeTenant, setActiveTenant] = useState<Tenant | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [question, setQuestion] = useState("");
  const [topK, setTopK] = useState(5);
  const [asking, setAsking] = useState(false);
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const turnCounterRef = useRef(0);

  // Initial load: tenants + backend health
  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        const [tenantList, healthData] = await Promise.all([
          fetchTenants(),
          fetchHealth().catch(() => null),
        ]);
        if (!mounted) return;
        setTenants(tenantList);
        setHealth(healthData);
        if (tenantList.length > 0) {
          setActiveTenant(tenantList[0]);
        }
      } catch (err) {
        if (!mounted) return;
        setUploadError(
          err instanceof Error ? err.message : "Failed to connect to API.",
        );
      }
    }
    void bootstrap();
    return () => {
      mounted = false;
    };
  }, []);

  const loadDocuments = useCallback(async (slug: string) => {
    try {
      const docs = await fetchDocuments(slug);
      setDocuments(docs);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Failed to load documents.",
      );
    }
  }, []);

  // Reload documents whenever active tenant changes
  useEffect(() => {
    if (!activeTenant) return;
    let cancelled = false;
    async function syncTenantDocuments(slug: string) {
      try {
        const docs = await fetchDocuments(slug);
        if (!cancelled) {
          setDocuments(docs);
        }
      } catch (err) {
        if (!cancelled) {
          setUploadError(
            err instanceof Error ? err.message : "Failed to load documents.",
          );
        }
      }
    }
    void syncTenantDocuments(activeTenant.slug);
    return () => {
      cancelled = true;
    };
  }, [activeTenant]);

  // Poll automatically while any document is still queued or processing in BullMQ
  useEffect(() => {
    if (!activeTenant) return;
    const hasActiveJob = documents.some(
      (d) => d.status === "queued" || d.status === "processing",
    );
    if (!hasActiveJob) return;

    const timer = setInterval(() => {
      void loadDocuments(activeTenant.slug);
    }, 1200);
    return () => clearInterval(timer);
  }, [activeTenant, documents, loadDocuments]);

  function handleSelectTenant(slug: string) {
    const next = tenants.find((t) => t.slug === slug);
    if (next && next.slug !== activeTenant?.slug) {
      setSelectedDocIds([]);
      setTurns([]);
      setUploadError(null);
      setActiveTenant(next);
    }
  }

  async function handleUploadFile(file: File) {
    if (!activeTenant) return;
    setUploading(true);
    setUploadError(null);
    try {
      await uploadDocument(activeTenant.slug, file);
      await loadDocuments(activeTenant.slug);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "PDF upload failed.",
      );
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteDoc(documentId: string) {
    if (!activeTenant) return;
    setUploadError(null);
    try {
      await deleteDocument(activeTenant.slug, documentId);
      setSelectedDocIds((prev) => prev.filter((id) => id !== documentId));
      await loadDocuments(activeTenant.slug);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Failed to remove document.",
      );
    }
  }

  function handleToggleSelectDoc(documentId: string) {
    setSelectedDocIds((prev) =>
      prev.includes(documentId)
        ? prev.filter((id) => id !== documentId)
        : [...prev, documentId],
    );
  }

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || !activeTenant || asking) return;

    turnCounterRef.current += 1;
    const turnId = `turn-${turnCounterRef.current}`;
    setAsking(true);
    setQuestion("");
    setTurns((prev) => [
      ...prev,
      { id: turnId, question: trimmed, loading: true },
    ]);

    try {
      const response = await askQuestion(activeTenant.slug, {
        question: trimmed,
        topK,
        documentIds: selectedDocIds.length > 0 ? selectedDocIds : undefined,
      });
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId ? { ...t, loading: false, response } : t,
        ),
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to answer question.";
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId ? { ...t, loading: false, error: message } : t,
        ),
      );
    } finally {
      setAsking(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  const starterPrompts =
    (activeTenant && SUGGESTED_PROMPTS[activeTenant.slug]) ||
    SUGGESTED_PROMPTS["acme-corp"];

  return (
    <div className="app-shell">
      <HeaderBar
        tenants={tenants}
        activeTenant={activeTenant}
        health={health}
        onSelectTenant={handleSelectTenant}
      />

      <div className="workspace-grid">
        <DocumentSidebar
          activeTenant={activeTenant}
          documents={documents}
          selectedDocIds={selectedDocIds}
          uploading={uploading}
          uploadError={uploadError}
          onUploadFile={handleUploadFile}
          onDeleteDoc={handleDeleteDoc}
          onToggleSelectDoc={handleToggleSelectDoc}
        />

        <main className="qa-stage">
          <div className="thread-scroll" id="qa-thread">
            {turns.length === 0 ? (
              <section className="welcome-panel">
                <h1 className="welcome-heading">
                  Ask {activeTenant?.name ?? "your organization"}&apos;s
                  documents
                </h1>
                <p className="welcome-copy">
                  Every answer is retrieved strictly from{" "}
                  <strong>{activeTenant?.name ?? "the active tenant"}</strong>
                  &apos;s indexed PDFs in PostgreSQL (<code>pgvector</code>) and
                  grounded with page-level source citations.
                </p>

                <div className="prompt-grid">
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt.text}
                      type="button"
                      className="prompt-chip"
                      onClick={() => void submitQuestion(prompt.text)}
                      disabled={asking || !activeTenant}
                    >
                      <span className="prompt-chip-tag">{prompt.tag}</span>
                      <span className="prompt-chip-text">{prompt.text}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : (
              turns.map((turn) => (
                <div key={turn.id} className="turn-block">
                  <div className="question-bubble">{turn.question}</div>
                  {turn.loading && (
                    <div className="answer-card">
                      <div className="metrics-strip">
                        Embedding query &amp; searching tenant vector index…
                      </div>
                    </div>
                  )}
                  {turn.error && (
                    <div className="error-banner" role="alert">
                      {turn.error}
                    </div>
                  )}
                  {turn.response && <AnswerBubble response={turn.response} />}
                </div>
              ))
            )}
          </div>

          <div className="composer-wrap">
            <form className="composer-form" onSubmit={handleFormSubmit}>
              <textarea
                id="rag-question-input"
                className="composer-input"
                placeholder={`Ask a question grounded in ${activeTenant?.name ?? "tenant"} documents…`}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void submitQuestion(question);
                  }
                }}
                rows={2}
              />
              <div className="composer-footer">
                <div className="composer-options">
                  <label htmlFor="topk-select">
                    Top-K chunks:{" "}
                    <select
                      id="topk-select"
                      className="topk-select"
                      value={topK}
                      onChange={(e) => setTopK(Number(e.target.value))}
                    >
                      <option value={3}>3</option>
                      <option value={5}>5</option>
                      <option value={8}>8</option>
                    </select>
                  </label>
                  {selectedDocIds.length > 0 && (
                    <span className="scope-indicator">
                      Scoped to {selectedDocIds.length} doc
                      {selectedDocIds.length === 1 ? "" : "s"}
                    </span>
                  )}
                </div>

                <button
                  id="ask-submit-btn"
                  type="submit"
                  className="ask-btn"
                  disabled={asking || question.trim().length < 3 || !activeTenant}
                >
                  {asking ? "Searching…" : "Ask Assistant"}
                </button>
              </div>
            </form>
          </div>
        </main>
      </div>
    </div>
  );
}
