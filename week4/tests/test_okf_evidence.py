"""Verify provenance around pi-okf concepts without substituting a memory backend."""
from __future__ import annotations

import json
from pathlib import Path
import shutil
import subprocess
import sys

import pytest
import yaml

from scripts.session_evidence import CONCEPT, EvidenceError, SessionEvidence


ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def project(tmp_path):
    target = tmp_path / "project"
    for name in ("docs", "tests", "app"):
        (target / name).mkdir(parents=True)
    (target / "docs/testing.md").write_text("```bash\npython -m pytest tests/test_session.py -q\n```\n")
    (target / "tests/test_session.py").write_text("def test_session():\n    assert True\n")
    (target / "app/session.py").write_text("# Test fixture session\n")
    (target / "app/config.py").write_text("SESSION_TTL_SECONDS = 30 * 60\n")
    return target


def author_concept(project: Path, metadata: dict, *, body: str = "# 测试入口\n以所列来源和命令为准。"):
    # Simulate an authored file for unit tests only; production writes come from pi.
    path = project / CONCEPT
    path.parent.mkdir(parents=True, exist_ok=True)
    frontmatter = {"type": "Fact", "title": "会话测试入口", **metadata}
    path.write_text("---\n" + yaml.safe_dump(frontmatter, allow_unicode=True, sort_keys=False)
                    + "---\n" + body + "\n")
    return path


def test_capture_executes_and_does_not_create_memory(project):
    result = SessionEvidence(project).capture()
    assert result["ok"]
    assert result["metadata"]["execution"]["counts"]["passed"] == 1
    assert result["metadata"]["execution"]["returncode"] == 0
    assert not (project / CONCEPT).exists()
    receipt = project / result["receipt_path"]
    assert receipt.is_file()
    assert receipt.stat().st_mode & 0o222 == 0


def test_new_process_verify_reads_authored_concept_and_receipt(project):
    result = SessionEvidence(project).capture()
    author_concept(project, result["metadata"])
    proc = subprocess.run([sys.executable, ROOT / "scripts/session_evidence.py", "--project", project,
                           "--action", "verify"], capture_output=True, text=True, check=True)
    verified = json.loads(proc.stdout)
    assert verified["verification"]["sources_current"]
    assert verified["verification"]["receipt_matches"]
    assert verified["record"]["version"] == 1
    assert verified["saved_path"] == str(project / CONCEPT)


def test_failed_capture_does_not_change_previous_concept(project):
    evidence = SessionEvidence(project)
    result = evidence.capture()
    concept = author_concept(project, result["metadata"])
    original = concept.read_bytes()
    (project / "tests/test_session.py").write_text("def test_session():\n    assert False\n")
    failed = evidence.capture()
    assert not failed["ok"]
    assert concept.read_bytes() == original
    assert len(list((project / "evidence").glob("*.json"))) == 1


def test_source_drift_migration_and_same_concept_update(project):
    evidence = SessionEvidence(project)
    first = evidence.capture()
    concept = author_concept(project, first["metadata"])
    (project / "tests/auth").mkdir()
    (project / "tests/test_session.py").rename(project / "tests/auth/test_session.py")
    (project / "docs/testing.md").write_text("python -m pytest tests/auth/test_session.py -q\n")
    stale = evidence.verify()
    assert stale["ok"] and stale["verification"]["status"] == "stale"
    assert any(not check["exists"] for check in stale["verification"]["sources"])
    second = evidence.capture()
    assert second["metadata"]["revision"] == 2
    assert author_concept(project, second["metadata"]) == concept
    assert evidence.verify()["verification"]["sources_current"]


def test_cross_project_concept_is_rejected(project, tmp_path):
    result = SessionEvidence(project).capture()
    author_concept(project, result["metadata"])
    other = tmp_path / "other"
    shutil.copytree(project, other)
    with pytest.raises(EvidenceError, match="different project"):
        SessionEvidence(other).verify()


def test_symlink_and_traversal_are_rejected(project, tmp_path):
    evidence = SessionEvidence(project)
    outside = tmp_path / "outside.py"
    outside.write_text("def test_session():\n    assert True\n")
    (project / "tests/test_session.py").unlink()
    (project / "tests/test_session.py").symlink_to(outside)
    with pytest.raises(EvidenceError, match="Symlinks"):
        evidence.capture()
    with pytest.raises(EvidenceError, match="relative"):
        evidence.path("../outside.py")


def test_forged_execution_does_not_match_actual_receipt(project):
    result = SessionEvidence(project).capture()
    result["metadata"]["execution"]["counts"]["passed"] = 999
    author_concept(project, result["metadata"])
    with pytest.raises(EvidenceError, match="actual execution receipt"):
        SessionEvidence(project).verify()


def test_secret_copied_into_concept_is_rejected(project):
    result = SessionEvidence(project).capture()
    author_concept(project, result["metadata"], body="password=not-a-real-secret")
    with pytest.raises(EvidenceError, match="credentials"):
        SessionEvidence(project).verify()


def test_symlinked_receipt_is_rejected(project, tmp_path):
    result = SessionEvidence(project).capture()
    author_concept(project, result["metadata"])
    receipt = project / result["receipt_path"]
    outside = tmp_path / "receipt.json"
    receipt.rename(outside)
    receipt.symlink_to(outside)
    with pytest.raises(EvidenceError, match="Symlinks"):
        SessionEvidence(project).verify()
