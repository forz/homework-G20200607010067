#!/usr/bin/env python3
"""Capture test evidence and verify pi-okf-authored knowledge against that evidence.

This helper does not create, edit, search, or delete OKF concepts. The actual
long-term memory is Markdown authored by pi using the upstream pi-okf workflow.
"""
from __future__ import annotations

import argparse
from datetime import date, datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from typing import Any
import uuid

import yaml


BACKEND = "pi-okf@0.4.0"
CONCEPT = "okf/testing/session-tests.md"
TEST_ENTRY = re.compile(r"tests/(?:auth/)?test_session\.py")
RECEIPT_PATH = re.compile(r"evidence/test-[a-f0-9]{32}\.json")
METADATA_KEYS = (
    "project_id", "project_root", "record_id", "revision", "test_entry",
    "test_command", "source_snapshots", "execution", "receipt_path",
)


class EvidenceError(ValueError):
    """A bounded error safe to return to the local model."""


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def normalize(value: Any) -> Any:
    """PyYAML parses unquoted timestamp scalars; normalize them for JSON equality."""
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: normalize(item) for key, item in value.items()}
    if isinstance(value, list):
        return [normalize(item) for item in value]
    return value


def reject_secrets(text: str) -> None:
    """Prevent common accidental credential copies, not a complete DLP scanner."""
    patterns = (
        r'(?i)\b(?:api[_-]?key|password|passwd|secret|access[_-]?token|authorization)["\']?\s*[=:]\s*["\']?[^\s,"\';]{4,}',
        r"(?i)\bbearer\s+[a-z0-9._~+/-]{8,}",
        r"\bsk-[A-Za-z0-9_-]{12,}",
        r"\bdemo-token\.[A-Za-z0-9_-]+",
        r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----",
        r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+",
    )
    if any(re.search(pattern, text) for pattern in patterns):
        raise EvidenceError("Apparent credentials are not allowed in project knowledge")


class SessionEvidence:
    def __init__(self, project: Path | str):
        self.project = Path(project).expanduser().resolve(strict=True)
        if not self.project.is_dir():
            raise EvidenceError("Project must be a directory")
        self.project_id = hashlib.sha256(str(self.project).encode()).hexdigest()[:24]

    def path(self, relative: str, *, must_exist: bool = True) -> Path:
        candidate = Path(relative)
        if candidate.is_absolute() or not candidate.parts or ".." in candidate.parts:
            raise EvidenceError("Evidence paths must be project-relative without '..'")
        current = self.project
        for part in candidate.parts:
            current = current / part
            if current.is_symlink():
                raise EvidenceError("Symlinks are not allowed for sources, receipts, or concepts")
        resolved = current.resolve()
        if not resolved.is_relative_to(self.project):
            raise EvidenceError("Evidence path escapes the current project")
        if must_exist and not resolved.is_file():
            raise EvidenceError(f"Required file does not exist: {relative}")
        return resolved

    def snapshots(self, paths: list[str]) -> list[dict]:
        return [{"path": relative, "sha256": sha256(self.path(relative)), "checked_at": utc_now()}
                for relative in sorted(paths)]

    def read_concept(self) -> tuple[dict, str]:
        text = self.path(CONCEPT).read_text(encoding="utf-8")
        if len(text) > 200_000:
            raise EvidenceError("Concept is too large for this coursework verifier")
        reject_secrets(text)
        match = re.match(r"\A---\s*\n(.*?)\n---\s*(?:\n|$)(.*)\Z", text, re.DOTALL)
        if not match:
            raise EvidenceError("Concept must have YAML frontmatter followed by Markdown")
        frontmatter = normalize(yaml.safe_load(match.group(1)))
        if not isinstance(frontmatter, dict) or not isinstance(frontmatter.get("type"), str) or not frontmatter["type"].strip():
            raise EvidenceError("Concept must declare a non-empty type")
        if not match.group(2).strip():
            raise EvidenceError("Concept body must not be empty")
        return frontmatter, match.group(2).strip()

    def identity(self, metadata: dict) -> None:
        if metadata.get("project_id") != self.project_id or metadata.get("project_root") != str(self.project):
            raise EvidenceError("Knowledge belongs to a different project")
        if metadata.get("record_id") != "session-tests":
            raise EvidenceError("Concept record_id must be session-tests")
        revision = metadata.get("revision")
        if not isinstance(revision, int) or isinstance(revision, bool) or revision < 1:
            raise EvidenceError("Concept revision must be a positive integer")

    def source_checks(self, snapshots: list[dict]) -> list[dict]:
        checks = []
        for source in snapshots:
            path = self.path(source["path"], must_exist=False)
            exists = path.is_file()
            actual = sha256(path) if exists else None
            checks.append({"path": source["path"], "exists": exists,
                           "expected_sha256": source["sha256"], "actual_sha256": actual,
                           "matches": actual == source["sha256"]})
        return checks

    def capture(self) -> dict:
        guide = self.path("docs/testing.md").read_text(encoding="utf-8")
        entries = re.findall(r"^\s*python -m pytest (tests/(?:auth/)?test_session\.py) -q\s*$", guide, re.MULTILINE)
        if len(set(entries)) != 1:
            raise EvidenceError("Testing guide must declare exactly one allowlisted session test command")
        entry = entries[0]
        sources = self.snapshots(["docs/testing.md", entry, "app/session.py", "app/config.py"])
        revision = 1
        if self.path(CONCEPT, must_exist=False).exists():
            current, _ = self.read_concept()
            self.identity(current)
            revision = current["revision"] + 1
        command = ["python", "-m", "pytest", entry, "-q"]
        argv = [sys.executable, "-m", "pytest", entry, "-q", "-p", "no:cacheprovider"]
        env = {key: value for key, value in os.environ.items()
               if key in {"PATH", "HOME", "TMPDIR", "SYSTEMROOT", "LANG", "LC_ALL"}}
        env.update(PYTEST_DISABLE_PLUGIN_AUTOLOAD="1", PYTHONDONTWRITEBYTECODE="1")
        started_at, started = utc_now(), time.monotonic()
        result = subprocess.run(argv, cwd=self.project, env=env, capture_output=True, text=True, timeout=60)
        counts = re.findall(r"\b(\d+) (passed|failed|skipped|error|errors|xfailed|xpassed)\b", result.stdout)
        execution = {"command": command, "executed_argv": argv, "python_executable": sys.executable,
                     "started_at": started_at, "finished_at": utc_now(),
                     "duration_seconds": round(time.monotonic() - started, 3),
                     "returncode": result.returncode, "counts": {name: int(number) for number, name in counts},
                     "stdout_sha256": hashlib.sha256(result.stdout.encode()).hexdigest(),
                     "stderr_sha256": hashlib.sha256(result.stderr.encode()).hexdigest(),
                     "verification_scope": "Only the documented pytest command against these source snapshots"}
        if result.returncode != 0:
            return {"ok": False, "backend": BACKEND, "error": "Tests failed; no successful receipt or memory was written",
                    "execution": execution}
        if not all(item["matches"] for item in self.source_checks(sources)):
            raise EvidenceError("Sources changed while tests ran; refusing to attest this result")
        receipt_relative = f"evidence/test-{uuid.uuid4().hex}.json"
        receipt_path = self.path(receipt_relative, must_exist=False)
        receipt_path.parent.mkdir(mode=0o700, exist_ok=True)
        metadata = {"project_id": self.project_id, "project_root": str(self.project),
                    "record_id": "session-tests", "revision": revision,
                    "test_entry": entry, "test_command": " ".join(command),
                    "source_snapshots": sources, "execution": execution,
                    "receipt_path": receipt_relative}
        payload = json.dumps({"schema": 1, "producer": "scripts/session_evidence.py", "metadata": metadata},
                             ensure_ascii=False, indent=2) + "\n"
        reject_secrets(payload)
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
        fd = os.open(receipt_path, flags, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        receipt_path.chmod(0o400)
        return {"ok": True, "backend": BACKEND, "metadata": metadata,
                "receipt_path": receipt_relative, "receipt_absolute_path": str(receipt_path),
                "instruction": "Copy metadata unchanged into the pi-okf concept frontmatter; this helper has not written any knowledge concept."}

    def verify(self) -> dict:
        frontmatter, body = self.read_concept()
        self.identity(frontmatter)
        missing = [key for key in METADATA_KEYS if key not in frontmatter]
        if missing:
            raise EvidenceError("Concept is missing evidence metadata: " + ", ".join(missing))
        entry = frontmatter["test_entry"]
        if not isinstance(entry, str) or not TEST_ENTRY.fullmatch(entry):
            raise EvidenceError("Concept test entry is outside the allowlist")
        expected_command = f"python -m pytest {entry} -q"
        if frontmatter["test_command"] != expected_command:
            raise EvidenceError("Concept test command does not match its entry")
        receipt_name = frontmatter["receipt_path"]
        if not isinstance(receipt_name, str) or not RECEIPT_PATH.fullmatch(receipt_name):
            raise EvidenceError("Invalid evidence receipt path")
        receipt = json.loads(self.path(receipt_name).read_text(encoding="utf-8"))
        if receipt.get("schema") != 1 or receipt.get("producer") != "scripts/session_evidence.py":
            raise EvidenceError("Invalid evidence receipt producer")
        actual_metadata = {key: frontmatter[key] for key in METADATA_KEYS}
        if actual_metadata != receipt.get("metadata"):
            raise EvidenceError("Concept metadata does not match the actual execution receipt")
        sources = frontmatter["source_snapshots"]
        expected_paths = {"docs/testing.md", entry, "app/session.py", "app/config.py"}
        if not isinstance(sources, list) or len(sources) != 4 or not all(isinstance(source, dict) for source in sources):
            raise EvidenceError("Concept must contain all four source snapshots")
        if {source.get("path") for source in sources} != expected_paths:
            raise EvidenceError("Concept source scope does not match the test evidence")
        for source in sources:
            if not isinstance(source.get("sha256"), str) or not re.fullmatch(r"[a-f0-9]{64}", source["sha256"]):
                raise EvidenceError("Invalid source SHA-256")
        execution = frontmatter["execution"]
        if not isinstance(execution, dict) or execution.get("returncode") != 0:
            raise EvidenceError("Concept does not attest a successful test execution")
        if execution.get("command") != expected_command.split():
            raise EvidenceError("Execution command does not match the documented test command")
        checks = self.source_checks(sources)
        current = all(item["matches"] for item in checks)
        verification = {"sources_current": current, "status": "current" if current else "stale",
                        "checked_at": utc_now(), "sources": checks, "receipt_matches": True,
                        "meaning": "Source hashes establish freshness; receipt equality verifies recorded execution, not every prose assertion."}
        return {"ok": True, "backend": BACKEND, "project_id": self.project_id,
                "saved_path": str(self.path(CONCEPT)), "bundle_path": str(self.project / "okf"),
                "record": {"id": "session-tests", "version": frontmatter["revision"],
                           "title": frontmatter.get("title", ""), "kind": frontmatter["type"],
                           "content": body, "sources": sources, "execution": execution,
                           "project_root": str(self.project), "test_entry": entry,
                           "test_command": frontmatter["test_command"],
                           "assertion_status": "test_execution_verified"},
                "verification": verification, "frontmatter": frontmatter}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--action", choices=["capture", "verify"], required=True)
    args = parser.parse_args()
    try:
        evidence = SessionEvidence(args.project)
        response = evidence.capture() if args.action == "capture" else evidence.verify()
    except (EvidenceError, OSError, yaml.YAMLError, json.JSONDecodeError, subprocess.TimeoutExpired) as error:
        response = {"ok": False, "backend": BACKEND,
                    "error": str(error) if isinstance(error, EvidenceError) else type(error).__name__}
    print(json.dumps(response, ensure_ascii=False, indent=2))
    return 0 if response["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
