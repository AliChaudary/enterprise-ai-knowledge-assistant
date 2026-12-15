from fastapi import FastAPI, File, HTTPException, UploadFile

from app.chunker import chunk_pages
from app.config import settings
from app.embeddings import EmbeddingService
from app.pdf_extractor import extract_pdf_pages
from app.rag import RagService
from app.schemas import (
    EmbedRequest,
    EmbedResponse,
    ExtractedChunk,
    IngestPdfResponse,
    RagAnswerRequest,
    RagAnswerResponse,
)

app = FastAPI(
    title="Enterprise AI Knowledge Assistant — AI Service",
    version="1.0.0",
    description="PDF extraction, overlapping text chunking, embeddings, and grounded RAG synthesis.",
)

embedding_service = EmbeddingService(settings)
rag_service = RagService(settings)


@app.get("/health")
async def health() -> dict[str, str | int]:
    return {
        "status": "ok",
        "provider": embedding_service.active_provider,
        "embedding_dim": settings.embedding_dim,
    }


@app.post("/ingest/pdf", response_model=IngestPdfResponse)
async def ingest_pdf(file: UploadFile = File(...)) -> IngestPdfResponse:
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are supported.")

    pdf_bytes = await file.read()
    if not pdf_bytes:
        raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")

    try:
        total_pages, pages = extract_pdf_pages(pdf_bytes)
    except Exception as exc:
        raise HTTPException(
            status_code=422, detail=f"Failed to parse PDF document: {exc}"
        ) from exc

    text_chunks = chunk_pages(
        pages,
        chunk_size_chars=settings.chunk_size_chars,
        chunk_overlap_chars=settings.chunk_overlap_chars,
    )
    if not text_chunks:
        raise HTTPException(
            status_code=422,
            detail="No extractable text found in PDF (scanned image PDFs require OCR).",
        )

    provider, vectors = await embedding_service.embed_texts(
        [c.content for c in text_chunks]
    )

    extracted_chunks = [
        ExtractedChunk(
            chunk_index=chunk.chunk_index,
            page_number=chunk.page_number,
            content=chunk.content,
            token_count=chunk.token_count,
            embedding=vector,
            metadata={
                "char_start": chunk.char_start,
                "char_end": chunk.char_end,
            },
        )
        for chunk, vector in zip(text_chunks, vectors, strict=True)
    ]

    return IngestPdfResponse(
        filename=file.filename,
        page_count=total_pages,
        chunk_count=len(extracted_chunks),
        embedding_dim=settings.embedding_dim,
        provider=provider,
        chunks=extracted_chunks,
    )


@app.post("/embeddings", response_model=EmbedResponse)
async def create_embeddings(payload: EmbedRequest) -> EmbedResponse:
    provider, vectors = await embedding_service.embed_texts(payload.texts)
    return EmbedResponse(
        provider=provider,
        embedding_dim=settings.embedding_dim,
        embeddings=vectors,
    )


@app.post("/rag/answer", response_model=RagAnswerResponse)
async def generate_rag_answer(payload: RagAnswerRequest) -> RagAnswerResponse:
    return await rag_service.generate_answer(payload.question, payload.contexts)
