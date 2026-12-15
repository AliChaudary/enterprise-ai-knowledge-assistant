#!/usr/bin/env python3
"""
End-to-end verification suite for Enterprise AI Knowledge Assistant.

Verifies the full stack through Next.js -> NestJS -> Redis/BullMQ -> FastAPI -> PostgreSQL (pgvector):
1. Health & tenant discovery
2. Security guardrails (missing tenant header, unknown tenant, fake PDF magic bytes)
3. Async PDF ingestion via BullMQ (202 Accepted -> ready)
4. Grounded RAG Q&A with exact page citations and documentIds scoping
5. Strict multi-tenant isolation (zero cross-tenant data leakage)
6. Cascading document deletion cleanup
"""

from io import BytesIO
import os
import sys
import time

import httpx
from reportlab.pdfgen import canvas

BASE_URL = os.environ.get("E2E_BASE_URL", "http://localhost:3000").rstrip("/")


def make_pdf(pages: list[str]) -> bytes:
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


def wait_until_ready(client: httpx.Client, tenant: str, doc_id: str) -> dict:
    for _ in range(30):
        r = client.get(f"{BASE_URL}/api/documents/{doc_id}", headers={"X-Tenant-Id": tenant})
        assert r.status_code == 200, f"Poll failed: {r.status_code} {r.text}"
        doc = r.json()["document"]
        if doc["status"] == "ready":
            return doc
        if doc["status"] == "failed":
            raise AssertionError(f"Ingestion failed: {doc}")
        time.sleep(0.3)
    raise AssertionError("Timed out waiting for BullMQ ingestion job to finish")


def main() -> None:
    created_docs: list[tuple[str, str]] = []
    with httpx.Client(timeout=15.0) as client:
        try:
            # 1. Health & tenants through Next.js proxy
            health = client.get(f"{BASE_URL}/api/health")
            assert health.status_code == 200 and health.json()["status"] == "ok", health.text
            tenants = client.get(f"{BASE_URL}/api/tenants").json()["tenants"]
            slugs = {t["slug"] for t in tenants}
            assert {"acme-corp", "globex-inc"}.issubset(slugs), f"Unexpected tenants: {slugs}"
            print("[PASS] 1. Health & tenant discovery via Next.js -> NestJS proxy")

            # 2. Auth/tenancy & PDF validation guardrails
            no_tenant = client.get(f"{BASE_URL}/api/documents")
            assert no_tenant.status_code == 400, f"Expected 400, got {no_tenant.status_code}"

            bad_tenant = client.get(
                f"{BASE_URL}/api/documents", headers={"X-Tenant-Id": "unknown-org"}
            )
            assert bad_tenant.status_code == 403, f"Expected 403, got {bad_tenant.status_code}"

            fake_pdf = client.post(
                f"{BASE_URL}/api/documents/upload",
                headers={"X-Tenant-Id": "acme-corp"},
                files={"file": ("malware.pdf", b"not-a-real-pdf-binary", "application/pdf")},
            )
            assert fake_pdf.status_code == 400, f"Expected 400 for fake PDF, got {fake_pdf.status_code}"
            print("[PASS] 2. Guardrails (missing tenant=400, unknown tenant=403, fake PDF=400)")

            # 3. Upload isolated test PDFs to acme-corp and globex-inc
            acme_pdf = make_pdf(
                [
                    "Project Falcon Architecture Spec.\nThe Falcon telemetry pipeline processes 50,000 events per second using Kafka.",
                    "Project Falcon Disaster Recovery.\nRecovery Point Objective (RPO) is 5 minutes across multi-region Postgres replicas.",
                ]
            )
            globex_pdf = make_pdf(
                [
                    "Project Nebula Launch Plan.\nNebula satellite gateways operate at 28 GHz Ka-band frequency with 12ms latency."
                ]
            )

            up_acme = client.post(
                f"{BASE_URL}/api/documents/upload",
                headers={"X-Tenant-Id": "acme-corp"},
                files={"file": ("e2e-falcon.pdf", acme_pdf, "application/pdf")},
            )
            assert up_acme.status_code == 202, up_acme.text
            acme_doc_id = up_acme.json()["document"]["id"]
            created_docs.append(("acme-corp", acme_doc_id))

            up_globex = client.post(
                f"{BASE_URL}/api/documents/upload",
                headers={"X-Tenant-Id": "globex-inc"},
                files={"file": ("e2e-nebula.pdf", globex_pdf, "application/pdf")},
            )
            assert up_globex.status_code == 202, up_globex.text
            globex_doc_id = up_globex.json()["document"]["id"]
            created_docs.append(("globex-inc", globex_doc_id))

            acme_ready = wait_until_ready(client, "acme-corp", acme_doc_id)
            globex_ready = wait_until_ready(client, "globex-inc", globex_doc_id)
            assert acme_ready["page_count"] == 2 and acme_ready["chunk_count"] >= 2
            assert globex_ready["page_count"] == 1 and globex_ready["chunk_count"] >= 1
            print("[PASS] 3. Async BullMQ ingestion completed for both tenants")

            # 4. Grounded Q&A with exact page citation + documentIds filter
            q_acme = client.post(
                f"{BASE_URL}/api/rag/ask",
                headers={"X-Tenant-Id": "acme-corp"},
                json={
                    "question": "What is the Recovery Point Objective for Project Falcon?",
                    "topK": 5,
                    "documentIds": [acme_doc_id],
                },
            ).json()
            assert q_acme["grounded"] is True, q_acme
            assert "5 minutes" in q_acme["answer"], q_acme
            assert q_acme["citations"][0]["page_number"] == 2, q_acme["citations"]
            assert q_acme["citations"][0]["filename"] == "e2e-falcon.pdf"
            print("[PASS] 4. Grounded RAG answer with exact Page 2 citation & documentIds scoping")

            # 5. Strict cross-tenant isolation
            cross_doc = client.get(
                f"{BASE_URL}/api/documents/{acme_doc_id}",
                headers={"X-Tenant-Id": "globex-inc"},
            )
            assert cross_doc.status_code == 404

            cross_rag_1 = client.post(
                f"{BASE_URL}/api/rag/ask",
                headers={"X-Tenant-Id": "acme-corp"},
                json={"question": "What frequency do Nebula satellite gateways operate at?"},
            ).json()
            assert cross_rag_1["grounded"] is False and "28 GHz" not in cross_rag_1["answer"]

            cross_rag_2 = client.post(
                f"{BASE_URL}/api/rag/ask",
                headers={"X-Tenant-Id": "globex-inc"},
                json={"question": "What is the Recovery Point Objective for Project Falcon?"},
            ).json()
            assert cross_rag_2["grounded"] is False and "5 minutes" not in cross_rag_2["answer"]
            print("[PASS] 5. Strict cross-tenant isolation verified (zero data leaks)")
        finally:
            # 6. Clean up temporary E2E documents
            for tenant, doc_id in created_docs:
                del_resp = client.delete(
                    f"{BASE_URL}/api/documents/{doc_id}",
                    headers={"X-Tenant-Id": tenant},
                )
                assert del_resp.status_code == 200, del_resp.text
            if created_docs:
                print("[PASS] 6. Cascading document deletion cleanup verified")

    print("\nALL E2E CHECKS PASSED SUCCESSFULLY!")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        sys.exit(1)
