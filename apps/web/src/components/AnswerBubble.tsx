"use client";

import { useState } from "react";
import type { RagAskResponse } from "@/lib/api";

interface AnswerBubbleProps {
  response: RagAskResponse;
}

export function AnswerBubble({ response }: AnswerBubbleProps) {
  const [activeCitation, setActiveCitation] = useState<number | null>(null);

  // Split answer into plain text and inline [1], [2] citation tokens
  const parts = response.answer.split(/(\[\d+\])/g);

  return (
    <article className="answer-card">
      <div className="answer-header">
        <span className={`grounded-tag ${response.grounded ? "yes" : "no"}`}>
          {response.grounded
            ? `Grounded · ${response.citations.length} source${response.citations.length === 1 ? "" : "s"}`
            : "Insufficient Evidence · No Hallucination"}
        </span>
        <span className="metrics-strip">
          embed {response.metrics.embeddingMs}ms · pgvector{" "}
          {response.metrics.retrievalMs}ms · rag {response.metrics.generationMs}ms
        </span>
      </div>

      <p className="answer-text">
        {parts.map((segment, i) => {
          const match = /^\[(\d+)\]$/.exec(segment);
          if (!match) {
            return <span key={i}>{segment}</span>;
          }
          const idx = Number(match[1]);
          const isActive = activeCitation === idx;
          return (
            <button
              key={i}
              type="button"
              className={`inline-cite-btn ${isActive ? "active" : ""}`}
              onClick={() => setActiveCitation(isActive ? null : idx)}
              title={`Highlight source [${idx}]`}
            >
              [{idx}]
            </button>
          );
        })}
      </p>

      {response.citations.length > 0 && (
        <div className="citations-block">
          <div className="citations-heading">Verified Source Citations</div>
          {response.citations.map((cite) => {
            const isHighlighted = activeCitation === cite.citation_index;
            return (
              <div
                key={cite.chunk_id}
                className={`citation-item ${isHighlighted ? "highlighted" : ""}`}
                onClick={() =>
                  setActiveCitation(isHighlighted ? null : cite.citation_index)
                }
              >
                <div className="citation-meta">
                  <span className="citation-source">
                    <span className="citation-index-pill">
                      [{cite.citation_index}]
                    </span>
                    {cite.filename} — Page {cite.page_number}
                  </span>
                  <span className="citation-score">
                    {(cite.similarity * 100).toFixed(1)}% cosine similarity
                  </span>
                </div>
                <p className="citation-excerpt">{cite.excerpt}</p>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}
