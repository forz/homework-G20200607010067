"""Publish both indexes as one immutable generation, then atomically switch readers."""
from __future__ import annotations

import json
import os
import shutil
import time
import uuid
from pathlib import Path

from llama_index.core import StorageContext, VectorStoreIndex, load_index_from_storage
from llama_index.core.schema import TextNode

from .ingest import inventory, load_nodes, sha256
from .retrieval import KeywordIndex


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def build(project: Path, root: Path, embedding) -> dict:
    started = time.perf_counter()
    project, root = project.resolve(), root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    nodes, sources = load_nodes(project)
    generation = uuid.uuid4().hex
    stage = root / (".building-" + generation)
    final = root / "generations" / generation
    stage.mkdir()
    old_manifest = None
    if (root / "active.json").exists():
        old = read_json(root / "active.json")
        old_manifest = read_json(root / "generations" / old["generation"] / "manifest.json")
        if old_manifest["project_root"] != str(project):
            shutil.rmtree(stage)
            raise ValueError("Index belongs to another project; use a separate index directory")
    try:
        vector = VectorStoreIndex(nodes, embed_model=embedding, show_progress=False)
        vector.storage_context.persist(persist_dir=str(stage / "vector"))
        keyword = KeywordIndex(nodes)
        write_json(stage / "nodes.json", [n.to_dict() for n in nodes])
        write_json(stage / "bm25.json", {"node_ids": [n.node_id for n in nodes],
                                        "tokenizer": "jieba-0.42.1", "corpus": keyword.corpus})
        if inventory(project) != sources:
            raise ValueError("Corpus changed during indexing; retry build")
        current_ids = {n.node_id for n in nodes}
        old_ids = set(old_manifest["node_ids"]) if old_manifest else set()
        vector_data = vector.storage_context.vector_store.to_dict()
        vectors = vector_data["embedding_dict"]
        dimensions = {len(v) for v in vectors.values()}
        if len(dimensions) != 1 or set(vectors) != current_ids:
            raise ValueError("Vector dimension or node identity mismatch")
        manifest = {"schema": 1, "generation": generation, "project_root": str(project),
                    "sources": sources, "node_count": len(nodes), "node_ids": sorted(current_ids),
                    "embedding": embedding.signature, "dimension": next(iter(dimensions)),
                    "removed_node_ids": sorted(old_ids - current_ids),
                    "previous_generation": old_manifest["generation"] if old_manifest else None,
                    "embedding_metrics": embedding.metrics,
                    "build_seconds": round(time.perf_counter() - started, 4)}
        manifest["artifacts"] = {str(p.relative_to(stage)): sha256(p.read_bytes())
                                 for p in stage.rglob("*.json")}
        write_json(stage / "manifest.json", manifest)
        final.parent.mkdir(exist_ok=True)
        stage.rename(final)
        pointer = root / (".active-" + generation)
        write_json(pointer, {"generation": generation})
        os.replace(pointer, root / "active.json")
        return {**manifest, "index_path": str(final), "sample": nodes[0].to_dict()}
    except BaseException:
        if stage.exists():
            shutil.rmtree(stage)
        raise


def load(project: Path, root: Path, embedding):
    project, root = project.resolve(), root.resolve()
    generation = read_json(root / "active.json")["generation"]
    if not isinstance(generation, str) or not __import__("re").fullmatch(r"[a-f0-9]{32}", generation):
        raise ValueError("Invalid generation pointer")
    directory = root / "generations" / generation
    manifest = read_json(directory / "manifest.json")
    if manifest["project_root"] != str(project):
        raise ValueError("Index belongs to another project")
    if manifest["embedding"] != embedding.signature:
        raise ValueError("Embedding configuration changed; rebuild both indexes")
    if manifest["sources"] != inventory(project):
        raise ValueError("Source files changed; rebuild both indexes before querying")
    for name, digest in manifest["artifacts"].items():
        path = directory / name
        if not path.resolve().is_relative_to(directory.resolve()) or sha256(path.read_bytes()) != digest:
            raise ValueError("Index artifact integrity check failed")
    nodes = [TextNode.from_dict(n) for n in read_json(directory / "nodes.json")]
    keyword_data = read_json(directory / "bm25.json")
    if keyword_data["node_ids"] != [n.node_id for n in nodes]:
        raise ValueError("BM25 and vector node identities differ")
    storage = StorageContext.from_defaults(persist_dir=str(directory / "vector"))
    vector = load_index_from_storage(storage, embed_model=embedding)
    stored_vectors = storage.vector_store.to_dict()["embedding_dict"]
    if set(stored_vectors) != set(keyword_data["node_ids"]):
        raise ValueError("Stale or missing nodes in vector index")
    if {len(v) for v in stored_vectors.values()} != {manifest["dimension"]}:
        raise ValueError("Vector dimension mismatch")
    return vector, KeywordIndex(nodes, keyword_data["corpus"]), manifest
