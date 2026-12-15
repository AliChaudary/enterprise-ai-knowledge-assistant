from io import BytesIO
import math

from fastapi.testclient import TestClient
from reportlab.pdfgen import canvas

from app.main import app

client = TestClient(app)


def _create_sample_pdf(pages: list[str]) -> bytes:
    buf = BytesIO()
    c = canvas.Canvas(buf)
    for page_text in pages:
        text_obj = c.beginText(50, 750)
        for line in page_text.splitlines():
            text_obj.textLine(line)
        c.drawText(text_obj)
        c.showPage()
    c.save()
    return buf.getvalue()


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


def test_health_endpoint() -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["embedding_dim"] == 768


def test_ingest_pdf_preserves_pages_and_generates_768_dim_embeddings() -> None:
    pdf_bytes = _create_sample_pdf(
        [
            "Acme Security Policy.\nAll production API keys must rotate every 90 days.\nMFA is mandatory for all engineering staff.",
            "Acme Parental Leave Policy.\nFull-time employees receive 16 weeks of paid parental leave.\nRequests must be submitted 30 days in advance.",
        ]
    )

    resp = client.post(
        "/ingest/pdf",
        files={"file": ("acme-handbook.pdf", pdf_bytes, "application/pdf")},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["page_count"] == 2
    assert body["chunk_count"] >= 2
    assert body["embedding_dim"] == 768

    pages_seen = {c["page_number"] for c in body["chunks"]}
    assert pages_seen == {1, 2}
    for chunk in body["chunks"]:
        assert len(chunk["embedding"]) == 768
        assert chunk["token_count"] > 0


def test_embeddings_rank_relevant_chunk_higher() -> None:
    resp = client.post(
        "/embeddings",
        json={
            "texts": [
                "How often must production API keys rotate?",
                "All production API keys must rotate every 90 days under Acme security policy.",
                "The cafeteria serves vegetarian pasta on Thursdays.",
            ]
        },
    )
    assert resp.status_code == 200
    q_vec, relevant_vec, unrelated_vec = resp.json()["embeddings"]
    assert _cosine_similarity(q_vec, relevant_vec) > _cosine_similarity(
        q_vec, unrelated_vec
    )


def test_rag_answer_includes_citations_and_refuses_ungrounded_queries() -> None:
    contexts = [
        {
            "chunk_id": "chunk-1",
            "document_id": "doc-1",
            "filename": "acme-handbook.pdf",
            "page_number": 2,
            "chunk_index": 1,
            "content": "Full-time employees receive 16 weeks of paid parental leave. Requests must be submitted 30 days in advance.",
            "similarity": 0.72,
        }
    ]

    # Grounded question
    resp = client.post(
        "/rag/answer",
        json={
            "question": "How many weeks of paid parental leave do employees receive?",
            "contexts": contexts,
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["grounded"] is True
    assert "16 weeks" in body["answer"]
    assert "[1]" in body["answer"]
    assert len(body["citations"]) == 1
    assert body["citations"][0]["page_number"] == 2

    # Unrelated question -> should refuse rather than hallucinate
    refusal = client.post(
        "/rag/answer",
        json={
            "question": "What is the stock ticker symbol of SpaceX?",
            "contexts": [
                {
                    **contexts[0],
                    "similarity": 0.02,
                }
            ],
        },
    )
    assert refusal.status_code == 200
    assert refusal.json()["grounded"] is False
    assert refusal.json()["citations"] == []
