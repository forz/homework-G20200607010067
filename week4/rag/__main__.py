from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from .answer import generate
from .embedding import LocalEmbedding
from .retrieval import hit_dict, rrf_fuse
from .store import build, load, write_json

QUESTION = "登录会话的有效期是多少分钟？"


def query(project: Path, index: Path, embedding, question: str, top_k: int = 5,
          candidates: int = 10, answer: bool = True) -> dict:
    if not 1 <= top_k <= candidates <= 100:
        raise ValueError("Require 1 <= top_k <= candidates <= 100")
    started = time.perf_counter()
    vector, keyword, manifest = load(project, index, embedding)
    vector_hits = vector.as_retriever(similarity_top_k=min(candidates, manifest["node_count"])).retrieve(question)
    keyword_hits = keyword.retrieve(question, candidates)
    hybrid = rrf_fuse([vector_hits, keyword_hits], top_k=top_k)
    evidence = [{"citation": i, **hit_dict(hit)} for i, hit in enumerate(hybrid, 1)]
    result = {"question": question, "generation": manifest["generation"],
              "embedding": embedding.signature, "embedding_metrics": embedding.metrics,
              "top_k": top_k, "candidate_k": candidates, "rrf_k": 60,
              "retrieval_seconds": round(time.perf_counter() - started, 4),
              "vector": [hit_dict(hit) for hit in vector_hits[:top_k]],
              "bm25": [hit_dict(hit) for hit in keyword_hits[:top_k]],
              "rrf": evidence, "real_model": False}
    if answer:
        result.update(generate(question, evidence))
        validation = result["validation"]
        result["answer_checks_passed"] = validation["citation_ids_valid"] and not validation["unsupported_minutes"]
        if "有效期" in question and "分钟" in question:
            result["answer_checks_passed"] = result["answer_checks_passed"] and validation["minute_claims_supported"]
    result["total_query_seconds"] = round(time.perf_counter() - started, 4)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="LlamaIndex + real Chinese embeddings + BM25/RRF")
    parser.add_argument("action", choices=["build", "query"])
    parser.add_argument("--project", type=Path, default=Path("login_demo"))
    parser.add_argument("--index", type=Path, default=Path(".runtime/rag-index"))
    parser.add_argument("--output", type=Path)
    parser.add_argument("--question", default=QUESTION)
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--candidates", type=int, default=10)
    parser.add_argument("--retrieve-only", action="store_true")
    args = parser.parse_args()
    try:
        embedding = LocalEmbedding()
        result = build(args.project, args.index, embedding) if args.action == "build" else query(
            args.project, args.index, embedding, args.question, args.top_k, args.candidates, not args.retrieve_only)
        result["ok"] = result.get("answer_checks_passed", True)
        if args.output:
            write_json(args.output, result)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0 if result["ok"] else 1
    except (ValueError, OSError, RuntimeError) as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
