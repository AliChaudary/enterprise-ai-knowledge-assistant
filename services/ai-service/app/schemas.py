from typing import Any

from pydantic import BaseModel, Field


class ExtractedChunk(BaseModel):
    chunk_index: int
    page_number: int
    content: str
    token_count: int
    embedding: list[float]
    metadata: dict[str, Any] = Field(default_factory=dict)


class IngestPdfResponse(BaseModel):
    filename: str
    page_count: int
    chunk_count: int
    embedding_dim: int
    provider: str
    chunks: list[ExtractedChunk]


class EmbedRequest(BaseModel):
    texts: list[str] = Field(..., min_length=1)


class EmbedResponse(BaseModel):
    provider: str
    embedding_dim: int
    embeddings: list[list[float]]


class RetrievedContext(BaseModel):
    chunk_id: str
    document_id: str
    filename: str
    page_number: int
    chunk_index: int
    content: str
    similarity: float


class Citation(BaseModel):
    citation_index: int
    chunk_id: str
    document_id: str
    filename: str
    page_number: int
    excerpt: str
    similarity: float


class RagAnswerRequest(BaseModel):
    question: str = Field(..., min_length=1)
    contexts: list[RetrievedContext] = Field(default_factory=list)


class RagAnswerResponse(BaseModel):
    answer: str
    citations: list[Citation]
    provider: str
    grounded: bool
