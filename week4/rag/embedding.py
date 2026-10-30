"""A real, local ONNX embedding model adapted to LlamaIndex."""
from __future__ import annotations

import os
import hashlib
import time
from pathlib import Path
from typing import Any

from llama_index.core.base.embeddings.base import BaseEmbedding
from pydantic import PrivateAttr


class LocalEmbedding(BaseEmbedding):
    _backend: Any = PrivateAttr()
    _calls: int = PrivateAttr(default=0)
    _texts: int = PrivateAttr(default=0)
    _seconds: float = PrivateAttr(default=0.0)
    _fingerprint: str = PrivateAttr()

    def __init__(self, model_name: str | None = None, **kwargs: Any):
        from fastembed import TextEmbedding

        name = model_name or os.getenv("EMBED_MODEL", "BAAI/bge-small-zh-v1.5")
        super().__init__(model_name=name, embed_batch_size=16, **kwargs)
        cache = Path(os.getenv("EMBED_CACHE_DIR", "~/.cache/week4-fastembed")).expanduser()
        self._backend = TextEmbedding(model_name=name, cache_dir=str(cache), threads=2)
        # Pin the actual downloaded weights/tokenizer, not just a model nickname.
        digest = hashlib.sha256()
        directory = Path(self._backend.model._model_dir)
        for path in sorted(p for p in directory.rglob("*") if p.is_file()):
            digest.update(str(path.relative_to(directory)).encode())
            with path.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
        self._fingerprint = digest.hexdigest()

    def _encode(self, texts: list[str], query: bool = False) -> list[list[float]]:
        started = time.perf_counter()
        method = self._backend.query_embed if query else self._backend.passage_embed
        vectors = [v.tolist() for v in method(texts)]
        self._calls += 1
        self._texts += len(texts)
        self._seconds += time.perf_counter() - started
        return vectors

    def _get_text_embedding(self, text: str) -> list[float]:
        return self._encode([text])[0]

    def _get_text_embeddings(self, texts: list[str]) -> list[list[float]]:
        return self._encode(texts)

    def _get_query_embedding(self, query: str) -> list[float]:
        return self._encode([query], query=True)[0]

    async def _aget_query_embedding(self, query: str) -> list[float]:
        import asyncio

        return await asyncio.to_thread(self._get_query_embedding, query)

    @property
    def signature(self) -> dict:
        return {"provider": "fastembed-onnx", "model": self.model_name,
                "real_embedding": True, "implementation": "fastembed-0.9.1-passage-query",
                "model_files_sha256": self._fingerprint}

    @property
    def metrics(self) -> dict:
        return {"calls": self._calls, "texts": self._texts,
                "seconds": round(self._seconds, 4), "api_tokens": None}
