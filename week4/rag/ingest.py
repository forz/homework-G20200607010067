"""Load only public coursework documents; retain source and version on each node."""
from __future__ import annotations

import hashlib
from pathlib import Path

from llama_index.core import Document
from llama_index.core.node_parser import MarkdownNodeParser, SentenceSplitter
from llama_index.core.schema import MetadataMode, TextNode


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def source_files(project: Path) -> list[Path]:
    # Deliberate allowlist: src/db contains demo credentials, and artifacts contain
    # an old full-flow answer. Neither belongs in this session-rules corpus.
    paths = sorted((project / "docs").glob("*.md"))
    paths += [project / "app" / "config.py", project / "app" / "session.py"]
    for path in paths:
        if not path.is_file() or not path.resolve().is_relative_to(project.resolve()):
            raise ValueError(f"Invalid or out-of-project corpus file: {path.name}")
    if not paths:
        raise ValueError("No coursework documents found")
    return paths


def inventory(project: Path) -> dict[str, str]:
    project = project.resolve()
    return {str(p.relative_to(project)): sha256(p.read_bytes()) for p in source_files(project)}


def load_nodes(project: Path) -> tuple[list[TextNode], dict[str, str]]:
    project = project.resolve()
    manifest = inventory(project)
    nodes = []
    markdown = MarkdownNodeParser()
    splitter = SentenceSplitter(chunk_size=384, chunk_overlap=32)
    for path in source_files(project):
        relative = str(path.relative_to(project))
        text = path.read_text(encoding="utf-8")
        doc = Document(text=text)
        sections = markdown.get_nodes_from_documents([doc]) if path.suffix == ".md" else [doc]
        cursor = 0
        for section in sections:
            heading = " > ".join(line.lstrip("# ").strip() for line in section.text.splitlines()
                                 if line.startswith("#")) or "module"
            for part in splitter.split_text(section.get_content(metadata_mode=MetadataMode.NONE)):
                position = text.find(part, cursor)
                if position < 0:
                    position = text.find(part)
                if position < 0:
                    raise ValueError(f"Cannot locate chunk in source: {relative}")
                cursor = position  # overlap is allowed
                start_line = text[:position].count("\n") + 1
                end_line = start_line + part.count("\n")
                node_id = sha256(f"{relative}\0{manifest[relative]}\0{position}\0{part}".encode())
                metadata = {"file_path": relative, "heading": heading,
                            "start_line": start_line, "end_line": end_line,
                            "source_sha256": manifest[relative], "project": "login_demo",
                            "record_type": "project_rule" if path.suffix == ".md" else "source_code"}
                nodes.append(TextNode(id_=node_id, text=part, metadata=metadata,
                                      excluded_embed_metadata_keys=list(metadata),
                                      excluded_llm_metadata_keys=list(metadata)))
    if not nodes or len({n.node_id for n in nodes}) != len(nodes):
        raise ValueError("Corpus is empty or has duplicate nodes")
    return nodes, manifest
