"use client";

import { useRef, useState } from "react";
import type { DocumentItem, Tenant } from "@/lib/api";

interface DocumentSidebarProps {
  activeTenant: Tenant | null;
  documents: DocumentItem[];
  selectedDocIds: string[];
  uploading: boolean;
  uploadError: string | null;
  onUploadFile: (file: File) => Promise<void>;
  onDeleteDoc: (documentId: string) => Promise<void>;
  onToggleSelectDoc: (documentId: string) => void;
}

export function DocumentSidebar({
  activeTenant,
  documents,
  selectedDocIds,
  uploading,
  uploadError,
  onUploadFile,
  onDeleteDoc,
  onToggleSelectDoc,
}: DocumentSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const readyCount = documents.filter((d) => d.status === "ready").length;
  const pendingCount = documents.filter(
    (d) => d.status === "queued" || d.status === "processing",
  ).length;

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    await onUploadFile(files[0]);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  return (
    <aside className="sidebar" aria-label="Organization Knowledge Base">
      <div className="section-header">
        <h2 className="section-title">Knowledge Base</h2>
        <span className="section-meta">
          {readyCount} ready{pendingCount > 0 ? ` · ${pendingCount} ingesting` : ""}
        </span>
      </div>

      <div
        id="pdf-upload-dropzone"
        role="button"
        tabIndex={0}
        className={`upload-zone ${dragActive ? "drag-active" : ""} ${uploading ? "uploading" : ""}`}
        onClick={() => !uploading && fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !uploading) {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (!uploading) {
            void handleFiles(e.dataTransfer.files);
          }
        }}
      >
        <input
          ref={fileInputRef}
          id="pdf-file-input"
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(e) => void handleFiles(e.target.files)}
        />
        <div className="upload-zone-title">
          {uploading ? "Uploading to BullMQ queue…" : "Upload PDF Document"}
        </div>
        <div className="upload-zone-hint">
          Drag & drop or click to ingest for{" "}
          <strong>{activeTenant?.name ?? "selected tenant"}</strong>
        </div>
      </div>

      {uploadError && (
        <div className="error-banner" role="alert">
          {uploadError}
        </div>
      )}

      <div className="doc-list" id="document-list">
        {documents.length === 0 ? (
          <div className="empty-docs">
            No PDFs uploaded for{" "}
            <strong>{activeTenant?.name ?? "this tenant"}</strong> yet. Upload a
            policy, manual, or report to begin asking grounded questions.
          </div>
        ) : (
          documents.map((doc) => {
            const isSelected = selectedDocIds.includes(doc.id);
            const canSelect = doc.status === "ready";
            return (
              <div
                key={doc.id}
                className={`doc-row ${isSelected ? "selected" : ""}`}
              >
                <div className="doc-row-top">
                  <label className="doc-select-label">
                    <input
                      type="checkbox"
                      className="doc-checkbox"
                      checked={isSelected}
                      disabled={!canSelect}
                      onChange={() => onToggleSelectDoc(doc.id)}
                      title={
                        canSelect
                          ? "Filter search to this document"
                          : "Available once ingestion completes"
                      }
                    />
                    <span className="doc-name">{doc.filename}</span>
                  </label>
                  <button
                    type="button"
                    className="doc-delete-btn"
                    onClick={() => void onDeleteDoc(doc.id)}
                    aria-label={`Delete ${doc.filename}`}
                    title="Delete document and its vector chunks"
                  >
                    Remove
                  </button>
                </div>

                <div className="doc-row-meta">
                  <span className={`status-badge ${doc.status}`}>
                    {doc.status}
                  </span>
                  <span className="doc-stats">
                    {doc.status === "ready"
                      ? `${doc.page_count}p · ${doc.chunk_count} chunks`
                      : "async worker"}
                  </span>
                </div>

                {doc.error_message && (
                  <div className="doc-error-text">{doc.error_message}</div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="isolation-note">
        Strict tenant isolation active: every upload and{" "}
        <code>pgvector</code> retrieval query is scoped to{" "}
        <code>X-Tenant-Id: {activeTenant?.slug ?? "…"}</code>.
      </div>
    </aside>
  );
}
