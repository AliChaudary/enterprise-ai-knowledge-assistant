from dataclasses import dataclass
from io import BytesIO
import re

from pypdf import PdfReader


@dataclass(frozen=True)
class PageText:
    page_number: int  # 1-based page number for human-readable citations
    text: str


def _clean_page_text(raw_text: str) -> str:
    """Normalize line breaks and excessive spacing while preserving paragraph boundaries."""
    text = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    # Collapse runs of spaces/tabs on the same line
    text = re.sub(r"[ \t]+", " ", text)
    # Collapse 3+ consecutive newlines into a paragraph break
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_pdf_pages(pdf_bytes: bytes) -> tuple[int, list[PageText]]:
    """
    Extract text per page from raw PDF bytes.

    Returns:
        (total_page_count, list_of_non_empty_pages)
    """
    reader = PdfReader(BytesIO(pdf_bytes))
    total_pages = len(reader.pages)
    pages: list[PageText] = []

    for idx, page in enumerate(reader.pages, start=1):
        raw = page.extract_text() or ""
        cleaned = _clean_page_text(raw)
        if cleaned:
            pages.append(PageText(page_number=idx, text=cleaned))

    return total_pages, pages
