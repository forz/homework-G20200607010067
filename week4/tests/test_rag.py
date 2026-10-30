"""Structural regressions use explicit test embeddings; real acceptance is separate."""
from pathlib import Path
import shutil

import pytest
from llama_index.core.embeddings import MockEmbedding
from llama_index.core.schema import NodeWithScore, TextNode

from rag.answer import check_citations
from rag.ingest import load_nodes
from rag.retrieval import KeywordIndex, rrf_fuse, tokenize
from rag.store import build, load, read_json


class TestEmbedding(MockEmbedding):
    __test__ = False

    @property
    def signature(self):
        return {"test_only": True, "model": "explicit-unit-test", "real_embedding": False}

    @property
    def metrics(self):
        return {"test_only": True}


@pytest.fixture
def project(tmp_path):
    target = tmp_path / "demo"
    shutil.copytree(Path(__file__).resolve().parents[1] / "login_demo", target,
                    ignore=shutil.ignore_patterns("node_modules", "__pycache__", ".pytest_cache", "dist"))
    return target


def test_rrf_rank_formula_and_duplicate_deduplication():
    a, b = TextNode(id_="a", text="a"), TextNode(id_="b", text="b")
    hit = lambda n, s: NodeWithScore(node=n, score=s)
    result = rrf_fuse([[hit(a, 0.9), hit(b, 0.8), hit(a, 0.7)], [hit(b, 100), hit(a, 90)]])
    assert {h.node.node_id for h in result} == {"a", "b"}
    assert all(h.score == pytest.approx(1 / 61 + 1 / 62) for h in result)


def test_sources_locatable_and_no_credentials_indexed(project):
    nodes, sources = load_nodes(project)
    assert len(nodes) >= 5
    assert "src/db/database.ts" not in sources
    assert "artifacts/login-flow.md" not in sources
    for node in nodes:
        source = (project / node.metadata["file_path"]).read_text()
        assert node.text in source
        assert node.metadata["source_sha256"] == sources[node.metadata["file_path"]]


def test_chinese_keyword_retrieval(project):
    nodes, _ = load_nodes(project)
    hits = KeywordIndex(nodes).retrieve("登录会话的有效期是多少分钟？", 5)
    assert any("30 分钟" in hit.node.text for hit in hits)
    assert "session_ttl_seconds" in tokenize("SESSION_TTL_SECONDS 会话")


def test_atomic_update_reload_and_stale_exclusion(project, tmp_path):
    embedding = TestEmbedding(embed_dim=8)
    root = tmp_path / "index"
    old = build(project, root, embedding)
    rules = project / "docs/session-rules.md"
    rules.write_text(rules.read_text().replace("30 分钟", "20 分钟"))
    with pytest.raises(ValueError, match="Source files changed"):
        load(project, root, embedding)
    new = build(project, root, embedding)
    assert new["generation"] != old["generation"]
    assert new["removed_node_ids"]
    vector, keyword, manifest = load(project, root, embedding)
    assert set(new["removed_node_ids"]).isdisjoint(n.node_id for n in keyword.nodes)
    assert set(new["removed_node_ids"]).isdisjoint(vector.storage_context.vector_store.to_dict()["embedding_dict"])
    assert manifest["generation"] == new["generation"]


def test_failed_build_keeps_previous_generation(project, tmp_path, monkeypatch):
    embedding = TestEmbedding(embed_dim=8)
    root = tmp_path / "index"
    old = build(project, root, embedding)
    def fail(*args, **kwargs):
        raise RuntimeError("interrupted keyword build")
    monkeypatch.setattr("rag.store.KeywordIndex", fail)
    with pytest.raises(RuntimeError):
        build(project, root, embedding)
    assert read_json(root / "active.json")["generation"] == old["generation"]


def test_cross_project_and_tampered_artifact_rejected(project, tmp_path):
    embedding = TestEmbedding(embed_dim=8)
    root = tmp_path / "index"
    built = build(project, root, embedding)
    with pytest.raises(ValueError, match="another project"):
        load(tmp_path / "other", root, embedding)
    (Path(built["index_path"]) / "bm25.json").write_text("{}")
    with pytest.raises(ValueError, match="integrity"):
        load(project, root, embedding)


def test_citation_validation_requires_matching_sentence_source():
    evidence = [{"text": "登录有效期20 分钟"}, {"text": "与有效期无关"}]
    assert check_citations("有效期是20分钟[1]。", evidence)["minute_claims_supported"]
    assert not check_citations("有效期是20分钟[2]。", evidence)["minute_claims_supported"]
    assert not check_citations("有效期是30分钟[1]。", evidence)["minute_claims_supported"]
    assert not check_citations("有效期是20分钟[9]。", evidence)["citation_ids_valid"]
