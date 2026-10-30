"""BM25 with Chinese tokenization and rank-based (not raw-score) fusion."""
from __future__ import annotations

import logging
import re

import jieba
from llama_index.core.schema import NodeWithScore, TextNode
from rank_bm25 import BM25Okapi

jieba.setLogLevel(logging.ERROR)


def tokenize(text: str) -> list[str]:
    tokens = []
    for part in re.findall(r"[a-z0-9_]+|[\u3400-\u9fff]+", text.lower()):
        tokens.extend(jieba.lcut(part) if re.search(r"[\u3400-\u9fff]", part) else [part])
    return tokens


class KeywordIndex:
    def __init__(self, nodes: list[TextNode], corpus: list[list[str]] | None = None):
        self.nodes = nodes
        self.corpus = corpus if corpus is not None else [tokenize(n.text) for n in nodes]
        if len(self.nodes) != len(self.corpus):
            raise ValueError("BM25 nodes and token corpus differ")
        self.bm25 = BM25Okapi(self.corpus)

    def retrieve(self, query: str, top_k: int = 5) -> list[NodeWithScore]:
        scores = self.bm25.get_scores(tokenize(query))
        order = sorted(range(len(scores)), key=lambda i: (-scores[i], self.nodes[i].node_id))
        return [NodeWithScore(node=self.nodes[i], score=float(scores[i])) for i in order[:top_k]]


def rrf_fuse(lists: list[list[NodeWithScore]], top_k: int = 5, k: int = 60) -> list[NodeWithScore]:
    if k < 1 or top_k < 1:
        raise ValueError("RRF k and top_k must be positive")
    scores, nodes = {}, {}
    for hits in lists:
        seen = set()
        for rank, hit in enumerate(hits, 1):
            key = hit.node.node_id
            if key in seen:
                continue
            seen.add(key)
            scores[key] = scores.get(key, 0.0) + 1.0 / (k + rank)
            nodes[key] = hit.node
    order = sorted(scores, key=lambda key: (-scores[key], key))[:top_k]
    return [NodeWithScore(node=nodes[key], score=scores[key]) for key in order]


def hit_dict(hit: NodeWithScore) -> dict:
    return {"node_id": hit.node.node_id, "score": hit.score,
            "text": hit.node.text, **hit.node.metadata}
