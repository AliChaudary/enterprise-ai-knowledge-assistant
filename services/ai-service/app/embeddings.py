from collections import Counter
import hashlib
import math
import re

import httpx

from app.config import Settings

STOPWORDS = frozenset(
    {
        "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "have",
        "in", "is", "it", "its", "of", "on", "or", "that", "the", "this", "to", "was",
        "were", "will", "with", "we", "you", "your", "our", "they", "their", "can",
        "what", "when", "where", "who", "how", "does", "do", "did", "about", "into",
    }
)


def _tokenize(text: str) -> list[str]:
    return [t for t in re.findall(r"[a-z0-9]+", text.lower()) if len(t) > 1]


def _local_embed_text(text: str, dim: int) -> list[float]:
    """
    Deterministic, zero-dependency 768-dim feature-hashing embedding.

    Combines:
    - Stopword-filtered unigrams (strong semantic/keyword match)
    - Bigrams (phrase specificity, e.g., "parental leave", "data retention")
    - Character 4-grams (morphological resilience, e.g., "refund" <-> "refunds")
    L2-normalized so cosine similarity behaves identically to dense neural embeddings.
    """
    vec = [0.0] * dim
    tokens = _tokenize(text)
    content_tokens = [t for t in tokens if t not in STOPWORDS] or tokens

    features: Counter[str] = Counter()
    for tok in content_tokens:
        features[f"u:{tok}"] += 1.6
        if len(tok) >= 4:
            for i in range(len(tok) - 3):
                features[f"c4:{tok[i : i + 4]}"] += 0.45

    for i in range(len(content_tokens) - 1):
        features[f"b:{content_tokens[i]}_{content_tokens[i + 1]}"] += 1.1

    for feat, raw_weight in features.items():
        # Sublinear TF scaling dampens repeated words
        weight = 1.0 + math.log(raw_weight) if raw_weight > 1.0 else raw_weight
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        val = int.from_bytes(digest, "little")
        bucket = val % dim
        sign = 1.0 if ((val >> 16) & 1) == 0 else -1.0
        vec[bucket] += sign * weight

    norm = math.sqrt(sum(v * v for v in vec))
    if norm > 0.0:
        vec = [round(v / norm, 6) for v in vec]
    return vec


class EmbeddingService:
    """Provider-agnostic embedding generator (local, OpenAI, Gemini)."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    @property
    def active_provider(self) -> str:
        if self.settings.ai_provider == "openai" and self.settings.openai_api_key:
            return "openai"
        if self.settings.ai_provider == "gemini" and self.settings.gemini_api_key:
            return "gemini"
        return "local"

    async def embed_texts(self, texts: list[str]) -> tuple[str, list[list[float]]]:
        provider = self.active_provider
        if provider == "openai":
            return provider, await self._embed_openai(texts)
        if provider == "gemini":
            return provider, await self._embed_gemini(texts)
        return "local", [_local_embed_text(t, self.settings.embedding_dim) for t in texts]

    async def _embed_openai(self, texts: list[str]) -> list[list[float]]:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                "https://api.openai.com/v1/embeddings",
                headers={"Authorization": f"Bearer {self.settings.openai_api_key}"},
                json={
                    "model": self.settings.openai_embedding_model,
                    "input": texts,
                    "dimensions": self.settings.embedding_dim,
                },
            )
            resp.raise_for_status()
            data = resp.json()["data"]
            data.sort(key=lambda item: item["index"])
            return [item["embedding"] for item in data]

    async def _embed_gemini(self, texts: list[str]) -> list[list[float]]:
        model = self.settings.gemini_embedding_model
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model}:batchEmbedContents?key={self.settings.gemini_api_key}"
        )
        requests_payload = [
            {
                "model": f"models/{model}",
                "content": {"parts": [{"text": text}]},
                "outputDimensionality": self.settings.embedding_dim,
            }
            for text in texts
        ]
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(url, json={"requests": requests_payload})
            resp.raise_for_status()
            return [item["values"] for item in resp.json()["embeddings"]]
