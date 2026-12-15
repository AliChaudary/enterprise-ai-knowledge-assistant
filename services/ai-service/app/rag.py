import re

import httpx

from app.config import Settings
from app.embeddings import STOPWORDS, _tokenize
from app.schemas import Citation, RagAnswerResponse, RetrievedContext

SYSTEM_PROMPT = """You are an Enterprise AI Knowledge Assistant.
Answer the user's question using ONLY the numbered context passages provided below.

Strict Rules:
1. Never invent facts, numbers, dates, or policies not explicitly present in the context.
2. Cite your sources inline immediately after each claim using bracketed numbers like [1] or [2].
3. If the provided context does not contain enough information to answer the question, reply:
   "I could not find relevant information in your organization's uploaded documents to answer this question."
4. Keep the answer concise, accurate, and executive-ready."""


def _make_excerpt(content: str, max_len: int = 220) -> str:
    compact = re.sub(r"\s+", " ", content).strip()
    if len(compact) <= max_len:
        return compact
    return compact[: max_len - 1].rsplit(" ", 1)[0] + "…"


def _build_context_block(contexts: list[RetrievedContext]) -> str:
    blocks = []
    for idx, ctx in enumerate(contexts, start=1):
        blocks.append(
            f"[{idx}] Document: {ctx.filename} (Page {ctx.page_number})\n{ctx.content}"
        )
    return "\n\n".join(blocks)


def _extract_referenced_indices(answer: str, max_idx: int) -> list[int]:
    found = [int(m) for m in re.findall(r"\[(\d+)\]", answer)]
    seen: list[int] = []
    for num in found:
        if 1 <= num <= max_idx and num not in seen:
            seen.append(num)
    return seen


def _build_citations(
    contexts: list[RetrievedContext], referenced: list[int]
) -> list[Citation]:
    indices = referenced if referenced else list(range(1, len(contexts) + 1))
    citations: list[Citation] = []
    for idx in indices:
        ctx = contexts[idx - 1]
        citations.append(
            Citation(
                citation_index=idx,
                chunk_id=ctx.chunk_id,
                document_id=ctx.document_id,
                filename=ctx.filename,
                page_number=ctx.page_number,
                excerpt=_make_excerpt(ctx.content),
                similarity=round(ctx.similarity, 4),
            )
        )
    return citations


class RagService:
    """Provider-agnostic grounded RAG answer synthesizer with verifiable citations."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    @property
    def active_provider(self) -> str:
        if self.settings.ai_provider == "openai" and self.settings.openai_api_key:
            return "openai"
        if self.settings.ai_provider == "gemini" and self.settings.gemini_api_key:
            return "gemini"
        return "local"

    async def generate_answer(
        self, question: str, contexts: list[RetrievedContext]
    ) -> RagAnswerResponse:
        if not contexts:
            return RagAnswerResponse(
                answer=(
                    "I could not find relevant information in your organization's "
                    "uploaded documents to answer this question."
                ),
                citations=[],
                provider=self.active_provider,
                grounded=False,
            )

        provider = self.active_provider
        if provider == "openai":
            return await self._answer_openai(question, contexts)
        if provider == "gemini":
            return await self._answer_gemini(question, contexts)
        return self._answer_local(question, contexts)

    def _answer_local(
        self, question: str, contexts: list[RetrievedContext]
    ) -> RagAnswerResponse:
        """
        Grounded extractive synthesis for zero-cost local mode.
        Scores sentences across retrieved chunks against the question terms + vector similarity,
        synthesizes a concise cited answer, and refuses when evidence is insufficient.
        """
        q_tokens = {t for t in _tokenize(question) if t not in STOPWORDS}
        if not q_tokens:
            q_tokens = set(_tokenize(question))

        scored_sentences: list[tuple[float, float, int, str]] = []
        min_matches = 2.0 if len(q_tokens) >= 3 else 1.0

        for idx, ctx in enumerate(contexts, start=1):
            sentences = [
                s.strip()
                for s in re.split(r"(?<=[.!?])\s+|\n+", ctx.content)
                if len(s.strip()) >= 15
            ]
            for sent in sentences:
                s_tokens = set(_tokenize(sent))
                overlap = len(q_tokens & s_tokens)
                # Also reward partial stem matches (e.g., "policy" vs "policies")
                partial = sum(
                    0.5
                    for qt in q_tokens
                    if qt not in s_tokens
                    and len(qt) >= 4
                    and any(st.startswith(qt[:4]) for st in s_tokens)
                )
                match_count = overlap + partial
                keyword_score = match_count / max(1, len(q_tokens))
                combined_score = (0.65 * keyword_score) + (0.35 * max(0.0, ctx.similarity))
                if match_count >= min_matches or keyword_score >= 0.45 or ctx.similarity >= 0.45:
                    scored_sentences.append((combined_score, match_count, idx, sent))

        scored_sentences.sort(key=lambda item: item[0], reverse=True)

        if not scored_sentences or scored_sentences[0][0] < 0.24:
            return RagAnswerResponse(
                answer=(
                    "I could not find relevant information in your organization's "
                    "uploaded documents to answer this question."
                ),
                citations=[],
                provider="local",
                grounded=False,
            )

        selected: list[tuple[int, str]] = []
        seen_sentences: set[str] = set()
        for score, _, idx, sent in scored_sentences:
            if selected and score < 0.22:
                break
            norm = sent.lower()
            if norm in seen_sentences:
                continue
            seen_sentences.add(norm)
            selected.append((idx, sent))
            if len(selected) >= 3:
                break

        answer_parts = [f"{sent.rstrip('.')} [{idx}]." for idx, sent in selected]
        answer = " ".join(answer_parts)
        referenced = _extract_referenced_indices(answer, len(contexts))

        return RagAnswerResponse(
            answer=answer,
            citations=_build_citations(contexts, referenced),
            provider="local",
            grounded=True,
        )

    async def _answer_openai(
        self, question: str, contexts: list[RetrievedContext]
    ) -> RagAnswerResponse:
        user_prompt = (
            f"Context passages:\n{_build_context_block(contexts)}\n\n"
            f"Question: {question}\n\n"
            "Provide a grounded answer with inline citations like [1], [2]."
        )
        async with httpx.AsyncClient(timeout=45.0) as client:
            resp = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {self.settings.openai_api_key}"},
                json={
                    "model": self.settings.openai_chat_model,
                    "temperature": 0.1,
                    "messages": [
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            resp.raise_for_status()
            answer = resp.json()["choices"][0]["message"]["content"].strip()

        referenced = _extract_referenced_indices(answer, len(contexts))
        grounded = len(referenced) > 0
        return RagAnswerResponse(
            answer=answer,
            citations=_build_citations(contexts, referenced) if grounded else [],
            provider="openai",
            grounded=grounded,
        )

    async def _answer_gemini(
        self, question: str, contexts: list[RetrievedContext]
    ) -> RagAnswerResponse:
        model = self.settings.gemini_chat_model
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model}:generateContent?key={self.settings.gemini_api_key}"
        )
        user_prompt = (
            f"Context passages:\n{_build_context_block(contexts)}\n\n"
            f"Question: {question}\n\n"
            "Provide a grounded answer with inline citations like [1], [2]."
        )
        async with httpx.AsyncClient(timeout=45.0) as client:
            resp = await client.post(
                url,
                json={
                    "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
                    "contents": [{"parts": [{"text": user_prompt}]}],
                    "generationConfig": {"temperature": 0.1},
                },
            )
            resp.raise_for_status()
            answer = (
                resp.json()["candidates"][0]["content"]["parts"][0]["text"].strip()
            )

        referenced = _extract_referenced_indices(answer, len(contexts))
        grounded = len(referenced) > 0
        return RagAnswerResponse(
            answer=answer,
            citations=_build_citations(contexts, referenced) if grounded else [],
            provider="gemini",
            grounded=grounded,
        )
