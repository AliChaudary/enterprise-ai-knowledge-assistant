from dataclasses import dataclass
import re

from app.pdf_extractor import PageText


@dataclass(frozen=True)
class TextChunk:
    chunk_index: int
    page_number: int
    content: str
    token_count: int
    char_start: int
    char_end: int


def estimate_tokens(text: str) -> int:
    """Lightweight token estimator (~4 chars per token in English prose)."""
    words = len(text.split())
    return max(1, int(words * 1.3))


def _split_into_sentences(text: str) -> list[str]:
    """Split text on paragraph boundaries and sentence punctuation."""
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    sentences: list[str] = []
    for para in paragraphs:
        parts = re.split(r"(?<=[.!?])\s+", para)
        for part in parts:
            cleaned = part.strip()
            if cleaned:
                sentences.append(cleaned)
    return sentences


def chunk_pages(
    pages: list[PageText],
    chunk_size_chars: int = 900,
    chunk_overlap_chars: int = 150,
) -> list[TextChunk]:
    """
    Split extracted PDF pages into overlapping chunks while preserving page_number.

    Strategy:
    - Chunk within each page so every chunk maps cleanly to an exact page citation.
    - Prefer sentence boundaries so chunks remain semantically coherent.
    - Carry over trailing sentences up to `chunk_overlap_chars` so facts spanning
      chunk boundaries aren't lost during vector retrieval.
    """
    if chunk_overlap_chars >= chunk_size_chars:
        raise ValueError("chunk_overlap_chars must be strictly less than chunk_size_chars")

    chunks: list[TextChunk] = []
    chunk_index = 0

    for page in pages:
        sentences = _split_into_sentences(page.text)
        if not sentences:
            continue

        current_sentences: list[str] = []
        current_len = 0
        cursor = 0

        for sentence in sentences:
            # Handle exceptionally long single sentences by slicing on word boundaries
            if len(sentence) > chunk_size_chars:
                if current_sentences:
                    chunk_text = " ".join(current_sentences).strip()
                    chunks.append(
                        TextChunk(
                            chunk_index=chunk_index,
                            page_number=page.page_number,
                            content=chunk_text,
                            token_count=estimate_tokens(chunk_text),
                            char_start=cursor,
                            char_end=cursor + len(chunk_text),
                        )
                    )
                    chunk_index += 1
                    cursor += len(chunk_text)
                    current_sentences = []
                    current_len = 0

                words = sentence.split()
                buf: list[str] = []
                buf_len = 0
                for word in words:
                    if buf and buf_len + len(word) + 1 > chunk_size_chars:
                        chunk_text = " ".join(buf)
                        chunks.append(
                            TextChunk(
                                chunk_index=chunk_index,
                                page_number=page.page_number,
                                content=chunk_text,
                                token_count=estimate_tokens(chunk_text),
                                char_start=cursor,
                                char_end=cursor + len(chunk_text),
                            )
                        )
                        chunk_index += 1
                        cursor += len(chunk_text)
                        # Keep word overlap
                        overlap_words: list[str] = []
                        ov_len = 0
                        for w in reversed(buf):
                            if ov_len + len(w) + 1 > chunk_overlap_chars:
                                break
                            overlap_words.insert(0, w)
                            ov_len += len(w) + 1
                        buf = overlap_words + [word]
                        buf_len = sum(len(w) for w in buf) + max(0, len(buf) - 1)
                    else:
                        buf.append(word)
                        buf_len += len(word) + (1 if len(buf) > 1 else 0)
                if buf:
                    current_sentences = [" ".join(buf)]
                    current_len = len(current_sentences[0])
                continue

            projected_len = current_len + len(sentence) + (1 if current_sentences else 0)
            if current_sentences and projected_len > chunk_size_chars:
                chunk_text = " ".join(current_sentences).strip()
                chunks.append(
                    TextChunk(
                        chunk_index=chunk_index,
                        page_number=page.page_number,
                        content=chunk_text,
                        token_count=estimate_tokens(chunk_text),
                        char_start=cursor,
                        char_end=cursor + len(chunk_text),
                    )
                )
                chunk_index += 1
                cursor += max(1, len(chunk_text) - chunk_overlap_chars)

                # Build overlap window from the tail of current_sentences
                overlap_sentences: list[str] = []
                overlap_len = 0
                for prev in reversed(current_sentences):
                    if overlap_len + len(prev) + 1 > chunk_overlap_chars:
                        break
                    overlap_sentences.insert(0, prev)
                    overlap_len += len(prev) + 1

                current_sentences = overlap_sentences + [sentence]
                current_len = sum(len(s) for s in current_sentences) + max(
                    0, len(current_sentences) - 1
                )
            else:
                current_sentences.append(sentence)
                current_len = projected_len

        if current_sentences:
            chunk_text = " ".join(current_sentences).strip()
            chunks.append(
                TextChunk(
                    chunk_index=chunk_index,
                    page_number=page.page_number,
                    content=chunk_text,
                    token_count=estimate_tokens(chunk_text),
                    char_start=cursor,
                    char_end=cursor + len(chunk_text),
                )
            )
            chunk_index += 1

    return chunks
