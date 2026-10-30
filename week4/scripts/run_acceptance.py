#!/usr/bin/env python3
"""Run the two assignments using fresh pi processes and real RAG model calls."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PYTHON = str(ROOT / ".venv/bin/python")


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run(command, log, *, cwd=ROOT, expected=0):
    env = {**os.environ, "PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1", "PYTHONDONTWRITEBYTECODE": "1"}
    result = subprocess.run([str(x) for x in command], cwd=cwd, env=env, text=True,
                            capture_output=True, timeout=400)
    # No credentials are intentionally printed; redact exact env secrets as a
    # final guard before retaining subprocess output.
    stdout, stderr = result.stdout, result.stderr
    for key, value in os.environ.items():
        if re.search(r"API_KEY|SECRET|TOKEN", key) and len(value) >= 8:
            stdout, stderr = stdout.replace(value, "[REDACTED]"), stderr.replace(value, "[REDACTED]")
    Path(log).write_text(stdout, encoding="utf-8")
    Path(str(log) + ".stderr.txt").write_text(stderr, encoding="utf-8")
    if result.returncode != expected:
        raise RuntimeError(f"Command failed ({result.returncode}); see {log}")
    return stdout



def migrate_tests(project):
    old = project / "tests/test_session.py"
    new = project / "tests/auth/test_session.py"
    new.parent.mkdir()
    old.rename(new)
    for file in [project / "README.md", *sorted((project / "docs").glob("*.md"))]:
        text = file.read_text(encoding="utf-8")
        file.write_text(text.replace("tests/test_session.py", "tests/auth/test_session.py"), encoding="utf-8")


def update_ttl(project):
    changed = []
    for file in [project / "README.md", *sorted((project / "docs").glob("*.md")), project / "app/config.py"]:
        old = file.read_text(encoding="utf-8")
        new = old.replace("30 分钟", "20 分钟").replace("30 * 60", "20 * 60")
        new = new.replace("minutes=29", "minutes=19").replace("minutes=30", "minutes=20")
        if new != old:
            file.write_text(new, encoding="utf-8")
            changed.append(str(file.relative_to(project)))
    test = project / "tests/test_session.py"
    text = test.read_text(encoding="utf-8")
    text = text.replace("thirty", "twenty").replace("30 * 60", "20 * 60")
    text = text.replace("minutes=30", "minutes=20").replace("minutes=29", "minutes=19").replace("minutes=31", "minutes=21")
    text = text.replace("20, 30, tzinfo", "20, 20, tzinfo")
    test.write_text(text, encoding="utf-8")
    changed.append("tests/test_session.py")
    return changed


def snapshot(project, output, name):
    path = output / (name + ".json")
    run([PYTHON, ROOT / "scripts/session_evidence.py", "--project", project,
         "--action", "verify"], path)
    return read(path)


def validate_okf(project, output, name):
    path = output / (name + ".json")
    run(["node", ROOT / "node_modules/pi-okf/bin/pi-okf.js", "validate", project / "okf", "--json"], path)
    return read(path)


def tree_hashes(directory):
    return {str(p.relative_to(directory)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in directory.rglob("*") if p.is_file()}


def run_memory(output, check):
    project = output / "memory-project"
    shutil.copytree(ROOT / "login_demo", project, ignore=shutil.ignore_patterns(
        "node_modules", "dist", "__pycache__", ".pytest_cache", ".pi", "okf", "evidence"))
    def pi(stage, phase, prompt):
        path = output / (stage + ".jsonl")
        run(["node", ROOT / "scripts/run_pi.mjs", "--project", project,
             "--output", path, "--phase", phase, "--prompt", prompt], output / (stage + ".runner.json"))
        return read(str(path) + ".summary.json")
    def tools_of(receipt):
        return {call["name"] for call in receipt["tool_calls"]}
    def successful_results(stage, name):
        events = [json.loads(line) for line in (output / (stage + ".jsonl")).read_text().splitlines() if line.strip()]
        return [event["result"].get("details", {}) for event in events
                if event.get("type") == "tool_execution_end" and event.get("toolName") == name and not event.get("isError")]
    print("2/8 pi-okf: real /okf-init authors the project knowledge bundle", flush=True)
    first = pi("memory-write", "init", "/okf-init 仅为当前 login_demo 项目建立会话测试长期记忆。"
        "按本包技能先 okf_spec、okf_inspect，读取 docs/testing.md 与 tests/test_session.py，"
        "调用 session_evidence capture 实际执行测试，使用 okf_init 创建缺失脚手架。"
        "将 capture.metadata 的全部字段逐字复制为 okf/testing/session-tests.md 顶层自定义 YAML 字段，"
        "另外遵守 OKF v0.2 的 type: Fact、title、description、tags、generated(by: process:pi-okf)、"
        "sources(每项resource为真实来源文件的file URI)；generated.at使用回执finished_at。"
        "正文说明当前测试路径、运行命令、来源、验证范围和下次必须重新核对。"
        "还创建 okf/testing/delete-demo.md 临时概念，仅写明此文件用于删除验收，没有后续保留价值，"
        "同样满足推荐元数据，来源引用当前 docs/testing.md。"
        "更新根 index.md 的概念链接和 log.md，避免创建其它概念。"
        "最后调用原包 okf_validate 和 session_evidence verify，报告实际存储路径和结果。不要修改业务文件。")
    before = snapshot(project, output, "memory-before")
    concept = Path(before["saved_path"])
    shutil.copyfile(concept, output / "memory-before.md")
    valid_before = validate_okf(project, output, "memory-validate-before")
    check("memory_backend_pi_okf", before["backend"] == "pi-okf@0.4.0" and concept.suffix == ".md")
    check("memory_native_init_workflow", tools_of(first) >= {"okf_spec", "okf_inspect", "okf_init", "okf_validate", "write", "session_evidence"})
    check("memory_persisted", concept.is_file() and before["record"]["version"] == 1 and before["verification"]["sources_current"])
    check("memory_format_valid_before", valid_before["ok"])
    print("3/8 New pi session: find and read OKF concepts, verify current sources", flush=True)
    bundle_before = tree_hashes(project / "okf")
    second = pi("memory-read", "read", "这是全新会话，使用当前项目的 pi-okf 知识包。"
        "先读取 okf/index.md，用 grep 按项目查找会话测试概念，再读取 okf/testing/session-tests.md；"
        "打开记忆引用的当前测试说明与测试文件，调用 session_evidence verify 核对文件存在和SHA256。"
        "本次只读，不运行测试、不写入或修改记忆。用中文回答测试入口、命令、来源文件与核对结果；"
        "把概念中保存的历史测试通过与本次核对来源区分。")
    read_paths = [c["args"].get("path", "") for c in second["tool_calls"] if c["name"] == "read"]
    check("memory_fresh_session", first["session_id"] != second["session_id"])
    check("memory_read_from_markdown", any(str(p).endswith("okf/index.md") for p in read_paths)
          and any(str(p).endswith("testing/session-tests.md") for p in read_paths))
    check("memory_project_search", bool(tools_of(second) & {"grep", "find"}))
    check("memory_read_verified_current_sources", all(
        any(str(p).endswith(source) for p in read_paths) for source in ("docs/testing.md", "tests/test_session.py"))
        and any(result.get("ok") and result.get("verification", {}).get("sources_current")
                for result in successful_results("memory-read", "session_evidence")))
    check("memory_search_succeeded", bool(successful_results("memory-read", "grep")
                                           or successful_results("memory-read", "find")))
    check("memory_lookup_read_only", tree_hashes(project / "okf") == bundle_before
          and not tools_of(second) & {"write", "edit", "okf_init", "okf_capture", "remove_knowledge_file"})
    print("4/8 Test migration, /okf-update, and exact temporary-concept deletion", flush=True)
    migrate_tests(project)
    stale = snapshot(project, output, "memory-stale")
    check("memory_detects_stale_sources", not stale["verification"]["sources_current"])
    third = pi("memory-update", "update", "/okf-update 会话测试已经迁移到 tests/auth/test_session.py，docs/testing.md已同步。"
        "只更新原来的 okf/testing/session-tests.md，不要另建概念或删除记录。"
        "先读原概念和索引，按技能调用okf_spec与okf_inspect，并读取新测试文件和说明。"
        "调用一次 session_evidence capture 实际运行新命令，将它返回的 metadata 所有字段原样替换概念对应字段，"
        "revision应为2；更新sources真实file URI及generated时间。正文当前入口只能是新路径，旧入口若保留只放历史说明。"
        "更新根index/log，保留delete-demo临时概念。最后okf_validate和session_evidence verify，返回同一保存路径、新命令与执行结果。")
    after = snapshot(project, output, "memory-after")
    shutil.copyfile(concept, output / "memory-after.md")
    valid_after = validate_okf(project, output, "memory-validate-after")
    check("memory_native_update_workflow", tools_of(third) >= {"okf_spec", "okf_inspect", "okf_validate", "session_evidence"}
          and bool(tools_of(third) & {"write", "edit"}))
    check("memory_updated_same_record", before["saved_path"] == after["saved_path"] and after["record"]["version"] == 2)
    check("memory_new_command_passed", after["record"]["execution"]["returncode"] == 0
          and "tests/auth/test_session.py" in after["record"]["execution"]["command"] and after["verification"]["sources_current"])
    check("memory_format_valid_after", valid_after["ok"])
    check("memory_three_real_sessions", len({first["session_id"], second["session_id"], third["session_id"]}) == 3
          and all(r["real_model"] and r["ok"] for r in (first, second, third)))
    scratch = project / "okf/testing/delete-demo.md"
    check("memory_delete_fixture_exists", scratch.is_file())
    scratch_hash = hashlib.sha256(scratch.read_bytes()).hexdigest()
    preserved = hashlib.sha256(concept.read_bytes()).hexdigest()
    fourth = pi("memory-delete", "delete", "/okf-compact all aggressive 只清理已明确没有保留价值的临时概念 okf/testing/delete-demo.md。"
        f"先读取它，调用 remove_knowledge_file 精确删除，参数sha256必须为 {scratch_hash}。"
        "同步清理index里的该链接，在log记下删除。不得修改session-tests.md或删除任何其它知识。"
        "完成后用原包okf_validate校验，明确报告被删路径。")
    delete_valid = validate_okf(project, output, "memory-validate-delete")
    check("memory_four_real_sessions", len({r["session_id"] for r in (first, second, third, fourth)}) == 4
          and all(r["real_model"] and r["ok"] for r in (first, second, third, fourth)))
    check("memory_upstream_skill_expanded", all(r["upstream_skill_expanded"] for r in (first, third, fourth)))
    check("memory_deleted_not_readable", not scratch.exists() and "remove_knowledge_file" in tools_of(fourth)
          and "delete-demo.md" not in (project / "okf/index.md").read_text())
    check("memory_delete_preserves_other_concepts", hashlib.sha256(concept.read_bytes()).hexdigest() == preserved and delete_valid["ok"])
    other = output / "other-project"
    other.mkdir()
    run([PYTHON, ROOT / "scripts/session_evidence.py", "--project", other, "--action", "verify"],
        output / "memory-other-project.json", expected=1)
    check("memory_project_isolation", not read(output / "memory-other-project.json")["ok"])
    return [first["session_id"], second["session_id"], third["session_id"], fourth["session_id"]]


def run_rag(output, check, summary, reuse=None):
    names = ["rag-build", "rag-query", "rag-update-build", "rag-update-query"]
    if reuse:
        print("5-7/8 Reuse unchanged real RAG receipts and verify retained artifacts", flush=True)
        previous = read(reuse / "summary.json")
        if not previous["passed"]:
            raise ValueError("Cannot reuse a failed acceptance run")
        for name in names:
            shutil.copyfile(reuse / (name + ".json"), output / (name + ".json"))
        built, original, rebuilt, updated = [read(output / (name + ".json")) for name in names]
        rag_project = Path(rebuilt["project_root"])
        check("reused_rag_sources_unchanged", all(hashlib.sha256((ROOT / "login_demo" / p).read_bytes()).hexdigest() == h
                                                  for p, h in built["sources"].items()))
        old_sources = read(reuse / "source-manifest.json")["sha256"]
        rag_sources = {p: h for p, h in old_sources.items() if p.startswith("rag/")}
        check("reused_rag_implementation_unchanged", bool(rag_sources) and all(
            hashlib.sha256((ROOT / p).read_bytes()).hexdigest() == h for p, h in rag_sources.items()))
        artifact_checks = []
        for generation in (built, rebuilt):
            directory = Path(generation["index_path"])
            manifest = read(directory / "manifest.json")
            artifact_checks.extend(hashlib.sha256((directory / p).read_bytes()).hexdigest() == h
                                   for p, h in manifest["artifacts"].items())
        check("reused_rag_artifacts_intact", bool(artifact_checks) and all(artifact_checks))
        summary["rag_reused_from"] = str(reuse.resolve())
        summary["rag_evidence_note"] = "Second question implementation and sources unchanged; actual prior embedding/model receipts reused, not regenerated."
    else:
        rag_project = output / "rag-project"
        shutil.copytree(ROOT / "login_demo", rag_project, ignore=shutil.ignore_patterns("node_modules", "dist", "__pycache__", ".pytest_cache", ".pi"))
        index = output / "rag-index"
        def rag(action, name):
            path = output / (name + ".json")
            run([PYTHON, "-m", "rag", action, "--project", rag_project, "--index", index,
                 "--output", path], output / (name + ".stdout.json"))
            return read(path)
        print("5/8 Real embeddings: persist both RAG indexes", flush=True)
        built = rag("build", "rag-build")
        print("6/8 Reload: three-way top-5 retrieval and real model answer", flush=True)
        original = rag("query", "rag-query")
        print("7/8 Update copy to 20 minutes and rebuild both indexes", flush=True)
        summary["ttl_changed_files"] = update_ttl(rag_project)
        run([PYTHON, "-m", "pytest", "tests/test_session.py", "-q"], output / "session-tests-20.txt", cwd=rag_project)
        run([PYTHON, "-m", "rag", "query", "--project", rag_project, "--index", index, "--retrieve-only"],
            output / "rag-stale-query.json", expected=1)
        check("rag_rejects_stale_sources", "Source files changed; rebuild both indexes before querying" in
              (output / "rag-stale-query.json.stderr.txt").read_text())
        rebuilt, updated = rag("build", "rag-update-build"), rag("query", "rag-update-query")
    check("real_embedding_and_index", built["embedding"]["real_embedding"] and built["dimension"] == 512 and built["node_count"] >= 5)
    check("three_way_top5", all(len(original[mode]) == 5 for mode in ("vector", "bm25", "rrf")))
    check("answer_30_with_citation", original["real_model"] and original["ok"] and bool(re.search(r"30\s*分钟", original["answer"])))
    check("answer_20_with_new_citation", updated["real_model"] and updated["ok"] and bool(re.search(r"20\s*分钟", updated["answer"]))
          and not re.search(r"30\s*分钟", updated["answer"]))
    active = Path(rebuilt["index_path"])
    nodes = read(active / "nodes.json")
    keyword_ids = set(read(active / "bm25.json")["node_ids"])
    vector_ids = set(read(active / "vector/default__vector_store.json")["embedding_dict"])
    node_ids = {n["id_"] for n in nodes}
    removed = set(rebuilt["removed_node_ids"])
    check("same_nodes_both_indexes", node_ids == keyword_ids == vector_ids)
    check("old_chunks_excluded", bool(removed) and removed.isdisjoint(node_ids)
          and removed.isdisjoint(h["node_id"] for mode in ("vector", "bm25", "rrf") for h in updated[mode]))
    check("no_old_ttl_in_active_corpus", all(not re.search(r"30\s*(?:分钟|\*\s*60)", n["text"]) for n in nodes))
    check("new_citations_match_current_sources", all(hashlib.sha256((rag_project / h["file_path"]).read_bytes()).hexdigest() == h["source_sha256"] for h in updated["rrf"]))
    summary["rag"] = {"node_count": built["node_count"], "embedding": built["embedding"], "dimension": built["dimension"],
                      "model": updated["model"], "before_generation": built["generation"], "after_generation": rebuilt["generation"],
                      "removed_node_count": len(removed)}


def main():
    parser = argparse.ArgumentParser(description="Real pi-okf memory acceptance plus hybrid RAG")
    parser.add_argument("--output", type=Path, default=ROOT / "output/acceptance" / datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ"))
    parser.add_argument("--reuse-rag", type=Path, help="Reuse and verify an unchanged successful RAG run; only pi-okf invokes the model anew")
    args = parser.parse_args()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit("Choose a new --output directory; retained evidence is never overwritten")
    if not all(os.getenv(k) for k in ("OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL_NAME")):
        raise SystemExit("Real pi acceptance requires OPENAI_API_KEY, OPENAI_BASE_URL and OPENAI_MODEL_NAME")
    output.mkdir(parents=True)
    summary = {"passed": False, "real_model_required": True, "memory_backend": "pi-okf@0.4.0", "checks": {}, "output": str(output)}
    def check(name, condition):
        summary["checks"][name] = bool(condition)
        if not condition:
            raise AssertionError(name)
    try:
        initial = {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
                   for p in (ROOT / "login_demo").rglob("*") if p.is_file() and p.suffix in {".py", ".ts", ".md"} and "node_modules" not in p.parts}
        print("1/8 Prepare pi search dependency and run local regression checks", flush=True)
        preflight = output / "pi-tools.json"
        try:
            run(["node", ROOT / "scripts/prepare_pi_tools.mjs"], preflight)
        except RuntimeError as error:
            detail = Path(str(preflight) + ".stderr.txt").read_text().strip()
            raise RuntimeError(f"Pi search dependency preflight failed before any model calls: {detail}") from error
        summary["tool_runtime"] = read(preflight)
        check("pi_search_dependency_ready", Path(summary["tool_runtime"]["rg_path"]).is_file())
        tests = run([PYTHON, "-m", "pytest", "tests", "-q"], output / "unit_tests.txt")
        summary["unit_tests"] = tests.strip()
        check("unit_tests_passed", "passed" in tests and "failed" not in tests)
        summary["sessions"] = run_memory(output, check)
        run_rag(output, check, summary, args.reuse_rag.resolve() if args.reuse_rag else None)
        check("original_demo_preserved", all(hashlib.sha256((ROOT / p).read_bytes()).hexdigest() == h for p, h in initial.items()))
        summary["passed"] = all(summary["checks"].values())
        summary["completed_at"] = datetime.now(timezone.utc).isoformat()
        write(output / "summary.json", summary)
        print("8/8 Render real receipts and capture six screenshots", flush=True)
        run([PYTHON, ROOT / "scripts/render_report.py", "--run", output], output / "render-report.txt")
        run(["node", ROOT / "scripts/capture_screenshots.mjs", "--run", output], output / "capture-screenshots.txt")
        check("six_screenshots", len(list((output / "screenshots").glob("*.png"))) == 6)
        write(output / "summary.json", summary)
        run([PYTHON, ROOT / "scripts/render_report.py", "--run", output], output / "render-report.txt")
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    except BaseException as error:
        summary.update(passed=False, failure=str(error))
        write(output / "summary.json", summary)
        raise


if __name__ == "__main__":
    main()

