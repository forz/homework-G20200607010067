#!/usr/bin/env python3
"""Render the six homework evidence panels from retained, real JSON receipts."""
from __future__ import annotations

import argparse
import html
import json
from pathlib import Path


def escape(value: object) -> str:
    return html.escape(str(value), quote=True)


def code(value: object) -> str:
    return f"<code>{escape(value)}</code>"


def load(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Expected an object in {path.name}")
    return data


def pretty(value: object) -> str:
    return f'<pre class="json">{escape(json.dumps(value, ensure_ascii=False, indent=2))}</pre>'


def status(value: object, true_label: str = "通过", false_label: str = "未通过") -> str:
    if value is True:
        return f'<span class="badge good">{escape(true_label)}</span>'
    if value is False:
        return f'<span class="badge bad">{escape(false_label)}</span>'
    return '<span class="badge neutral">未记录 / 未核验</span>'


def facts(rows: list[tuple[str, object]]) -> str:
    return '<dl class="facts">' + "".join(
        f"<dt>{escape(label)}</dt><dd>{code(value)}</dd>" for label, value in rows
    ) + "</dl>"


def answer_box(data: dict) -> str:
    body = data.get("answer")
    if data.get("real_model") is not True or not isinstance(body, str) or not body.strip():
        raise ValueError("A real model answer is missing from the supplied receipt")
    return (f'<div class="answer"><div class="eyebrow">模型原始回答 · {escape(data.get("model", "未记录"))}'
            f' · real_model={escape(data.get("real_model", "未记录"))}</div>'
            f'<div class="answer-text">{escape(body)}</div></div>')


def section(number: int, ident: str, title: str, subtitle: str, content: str, sources: list[str]) -> str:
    links = " · ".join(f'<a href="{escape(name)}">{escape(name)}</a>' for name in sources)
    return (f'<section id="{ident}" class="evidence-card">'
            f'<header><div class="step">{number:02d} / 06</div><div><h2>{escape(title)}</h2>'
            f'<p>{escape(subtitle)}</p></div></header>{content}'
            '<footer><strong>截图说明：</strong>这是实际执行回执生成的报告页面，非原始终端截图；'
            f'没有模拟模型回答。<br>原始证据：{links}</footer></section>')


def memory_sources(receipt: dict) -> str:
    record = receipt.get("record", {})
    checks = {item["path"]: item for item in receipt.get("verification", {}).get("sources", [])}
    rows = []
    for source in record.get("sources", []):
        check = checks.get(source["path"], {})
        rows.append("<tr>" + f'<td>{code(source["path"])}</td>'
                    f'<td>{code(source["sha256"])}</td>'
                    f'<td>{status(check.get("exists"), "存在", "缺失")}</td>'
                    f'<td>{status(check.get("matches"), "一致", "不一致")}</td></tr>')
    return ('<table class="source-table"><thead><tr><th>来源文件</th><th>保存时 SHA-256（完整）</th>'
            '<th>核验时存在</th><th>哈希核验</th></tr></thead><tbody>' + "".join(rows) + '</tbody></table>')


def tool_table(receipt: dict) -> str:
    rows = []
    for index, call in enumerate(receipt.get("tool_calls", []), 1):
        rows.append(f'<tr><td>{index}</td><td>{code(call.get("name"))}</td>'
                    f'<td>{code(json.dumps(call.get("args", {}), ensure_ascii=False))}</td></tr>')
    return ('<table><thead><tr><th>#</th><th>实际调用工具</th><th>参数</th></tr></thead><tbody>'
            + "".join(rows) + '</tbody></table>')


def native_validation(run: Path, stage: str) -> dict:
    """Read pi-okf's own result; never infer format validity from file existence."""
    suffix = {"write": "before", "update": "after", "delete": "delete"}[stage]
    standalone = run / f"memory-validate-{suffix}.json"
    if standalone.is_file():
        return load(standalone)
    report = {}
    events_path = run / f"memory-{stage}.jsonl"
    if events_path.is_file():
        for line in events_path.read_text(encoding="utf-8").splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if event.get("type") == "tool_execution_end" and event.get("toolName") == "okf_validate":
                details = event.get("result", {}).get("details", {})
                if isinstance(details, dict):
                    report = details
    return report


def validation_box(report: dict, verification: dict) -> str:
    valid = report.get("valid", report.get("ok"))
    warnings = report.get("warnings")
    warning_count = len(warnings) if isinstance(warnings, list) else "未记录"
    return ('<div class="checks">pi-okf 原生格式校验 ' + status(valid)
            + f' <span>警告数：{escape(warning_count)}</span> 来源当前一致 '
            + status(verification.get("sources_current")) + '</div>'
            + '<p class="hash">格式校验只检查 OKF 结构；来源/执行核验由独立证据检查完成，不等同于全部业务行为正确。</p>')


def concept_box(receipt: dict) -> str:
    body = receipt.get("record", {}).get("content", "")
    excerpt = body[:1200]
    label = "实际 Markdown 正文" + ("（前 1200 字，完整文件见原始证据）" if len(body) > 1200 else "")
    return f'<h3>{escape(label)}</h3><pre class="json">{escape(excerpt)}</pre>'


def index_check(build: dict) -> dict:
    """Derive index identity checks from the actual persisted JSON, when present."""
    directory = Path(build["index_path"])
    try:
        bm25 = load(directory / "bm25.json")
        vector = load(directory / "vector" / "default__vector_store.json")
        vector_ids = set(vector["embedding_dict"])
        keyword_ids = set(bm25["node_ids"])
        expected = set(build["node_ids"])
        removed = set(build.get("removed_node_ids", []))
        return {"available": True, "same_nodes": vector_ids == keyword_ids == expected,
                "vector_nodes": len(vector_ids), "bm25_nodes": len(keyword_ids),
                "old_nodes_excluded": not (removed & (vector_ids | keyword_ids)),
                "removed_nodes": len(removed)}
    except (OSError, KeyError, TypeError, ValueError):
        return {"available": False, "same_nodes": None, "old_nodes_excluded": None,
                "removed_nodes": len(build.get("removed_node_ids", []))}


def retrieval_columns(data: dict) -> str:
    columns = []
    for name, title in (("vector", "向量检索"), ("bm25", "BM25 关键词"), ("rrf", "RRF 混合")):
        hits = data.get(name, [])
        items = []
        for index, hit in enumerate(hits, 1):
            text = hit.get("text", "")
            excerpt = text[:180]
            if len(text) > 180:
                excerpt += "……（节选，完整内容见原始 JSON）"
            score = hit.get("score")
            score_text = f"{score:.6f}" if isinstance(score, (int, float)) else str(score)
            items.append(f'<article class="hit"><div class="rank">#{index} <span>score {escape(score_text)}</span></div>'
                         f'<div class="source">{code(hit.get("file_path", "未记录"))}</div>'
                         f'<div class="heading">{escape(hit.get("heading", ""))} · '
                         f'L{escape(hit.get("start_line", "?"))}–{escape(hit.get("end_line", "?"))}</div>'
                         f'<p>{escape(excerpt)}</p></article>')
        columns.append(f'<div class="retrieval-column"><h3>{escape(title)} <small>Top {len(hits)}</small></h3>'
                       + "".join(items) + '</div>')
    return '<div class="retrieval-grid">' + "".join(columns) + '</div>'


def citations(data: dict, *, show_text: bool = False) -> str:
    cited = set(data.get("validation", {}).get("citation_ids", []))
    rows = []
    for hit in data.get("rrf", []):
        number = hit.get("citation")
        description = (f'{code(hit.get("file_path", "未记录"))} § {escape(hit.get("heading", ""))}'
                       f'<br><span class="hash">SHA-256：{escape(hit.get("source_sha256", "未记录"))}</span>')
        if show_text and number in cited:
            description += f'<blockquote>{escape(hit.get("text", ""))}</blockquote>'
        rows.append(f'<tr><td>[{escape(number)}]</td><td>{description}</td>'
                    f'<td>{"模型已引用" if number in cited else "本轮候选"}</td></tr>')
    return ('<h3>本轮引用映射</h3><table class="citation-table"><thead><tr><th>编号</th><th>来源与版本</th>'
            '<th>使用情况</th></tr></thead><tbody>' + "".join(rows) + '</tbody></table>')


STYLE = """
* { box-sizing: border-box; }
body { margin: 0; background: #eef2f7; color: #172337; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 15px; line-height: 1.6; }
main { width: 1260px; margin: 0 auto; padding: 26px 0 50px; }
.overview { padding: 26px 32px; background: #172b47; color: white; border-radius: 14px; margin-bottom: 24px; }
.overview p { color: #d0dcef; margin: 8px 0; }
.overview code { color: #e2ebf8; }
h1 { margin: 0; font-size: 30px; } h2 { font-size: 26px; margin: 0; } h3 { margin: 24px 0 10px; font-size: 18px; }
p { margin: 9px 0; } a { color: #356aa3; text-decoration: none; overflow-wrap: anywhere; }
.evidence-card { background: white; padding: 30px 34px; border: 1px solid #dce4ef; border-radius: 14px; margin: 24px 0; overflow: hidden; }
.evidence-card header { display: flex; gap: 18px; padding-bottom: 20px; margin-bottom: 22px; border-bottom: 2px solid #e5ecf5; align-items: center; }
header p { margin: 4px 0 0; color: #667589; }
.step { flex: none; width: 76px; height: 56px; display: grid; place-items: center; font-weight: 750; color: #245a94; background: #e8f1fb; border-radius: 10px; }
.facts { margin: 14px 0; display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 7px 16px; }
.facts dt { color: #617185; }.facts dd { margin: 0; overflow-wrap: anywhere; }
code, pre { font-family: "SFMono-Regular", Consolas, "PingFang SC", monospace; font-size: 13px; overflow-wrap: anywhere; white-space: pre-wrap; }
code { color: #244366; }.hash { font-family: "SFMono-Regular", Consolas, monospace; font-size: 12px; color: #708096; overflow-wrap: anywhere; }
.badge { display: inline-block; padding: 2px 10px; border-radius: 5px; font-size: 13px; font-weight: 650; white-space: nowrap; }
.good { background: #e7f5eb; color: #24663b; }.bad { background: #fceae8; color: #a83e32; }.neutral { background: #edf0f4; color: #606b7a; }
.notice { padding: 12px 15px; background: #fff6df; border-left: 3px solid #d6a64b; color: #705822; margin: 16px 0; }
.checks { display: flex; flex-wrap: wrap; gap: 12px 24px; padding: 13px 16px; margin: 16px 0; background: #f4f7fb; border-radius: 8px; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 14px 0; font-size: 14px; }
th { text-align: left; color: #65758b; background: #f2f5f9; font-weight: 650; }
td, th { padding: 10px 12px; border: 1px solid #e0e7ef; vertical-align: top; overflow-wrap: anywhere; }
table th:first-child { width: 52px; } table th:nth-child(2) { width: 170px; }
.source-table th:first-child { width: 260px; }.source-table th:nth-child(2) { width: auto; }.source-table th:nth-child(3), .source-table th:nth-child(4) { width: 100px; }
.citation-table th:first-child { width: 62px; }.citation-table th:nth-child(2) { width: auto; }.citation-table th:last-child { width: 104px; }
.answer { border: 1px solid #cde4d6; background: #f0f8f3; border-radius: 9px; padding: 18px 21px; margin: 22px 0; }
.eyebrow { color: #337153; font-size: 13px; font-weight: 650; margin-bottom: 10px; }
.answer-text { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 15px; line-height: 1.75; }
.retrieval-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.retrieval-column h3 { background: #edf3fb; border-radius: 7px; padding: 11px 13px; margin-top: 8px; }
small { font-size: 12px; color: #6e7d91; font-weight: normal; }.hit { padding: 12px 13px; border: 1px solid #dfe7f1; border-radius: 7px; margin: 10px 0; }
.rank { font-weight: 750; color: #2a588a; }.rank span { float: right; color: #6d7d92; font-size: 12px; font-weight: 500; }
.source { margin-top: 5px; }.source code { font-size: 12px; }.heading { font-size: 12px; color: #778496; margin: 4px 0; }
.hit p { font-size: 13px; white-space: pre-wrap; line-height: 1.6; }.json { background: #f3f6fa; padding: 16px; border-radius: 8px; }
blockquote { margin: 10px 0 0; border-left: 3px solid #c4d4e6; padding: 4px 12px; background: #f7f9fc; white-space: pre-wrap; }
footer { border-top: 1px solid #dce5f0; margin-top: 24px; padding-top: 14px; color: #7a8798; font-size: 12px; line-height: 1.8; }
summary { cursor: pointer; } .raw { margin-top: 16px; }
"""


def render(run: Path) -> Path:
    names = ["memory-write.jsonl.summary.json", "memory-read.jsonl.summary.json", "memory-update.jsonl.summary.json",
             "memory-before.json", "memory-after.json", "memory-stale.json", "rag-build.json", "rag-query.json",
             "rag-update-build.json", "rag-update-query.json", "summary.json"]
    data = {name: load(run / name) for name in names}
    write, read, update = (data[name] for name in names[:3])
    before, after, stale = (data[name] for name in names[3:6])
    build, query, rebuild, requery, summary = (data[name] for name in names[6:])
    original, refreshed = before["record"], after["record"]
    for receipt in (before, after):
        if receipt.get("backend") != "pi-okf@0.4.0" or Path(receipt.get("saved_path", "")).suffix != ".md":
            raise ValueError("The first assignment requires actual pi-okf Markdown memory receipts")
    before_validation = native_validation(run, "write")
    after_validation = native_validation(run, "update")
    delete_validation = native_validation(run, "delete")
    reused_from = summary.get("rag_reused_from") or summary.get("reused_from") or summary.get("rag", {}).get("reused_from")
    reuse_notice = (f'<div class="notice">本题复用已保留的真实 RAG 执行证据：{code(reused_from)}。'
                    '本次更新第一题，未重新调用第二题的 Embedding 或生成模型；以下代次、分数和回答保留原值。</div>') if reused_from else ""
    panels = []
    execution = original.get("execution", {})
    panels.append(section(1, "memory-write", "pi-okf · 建库与写入", "通过原包 /okf-init 工作流，真实模型基于项目文件与测试回执编写 Markdown 概念。",
        facts([("长期记忆实现", before.get("backend")), ("知识包目录", before.get("bundle_path")),
               ("会话 ID", write.get("session_id")), ("Markdown 保存路径", before.get("saved_path")),
               ("项目 / 记录 / 版本", f'{before.get("project_id")} / {original.get("id")} / v{original.get("version")}'),
               ("执行命令", " ".join(execution.get("command", []))),
               ("实际执行结果", f'returncode={execution.get("returncode")} · counts={execution.get("counts")}'),
               ("执行时间", execution.get("finished_at"))])
        + memory_sources(before) + validation_box(before_validation, before.get("verification", {}))
        + concept_box(before) + answer_box(write), [names[0], names[3], "memory-before.md", "memory-validate-before.json"]))

    panels.append(section(2, "memory-read", "pi-okf · 新会话查询与核对", "独立 pi 新会话从 index.md 定位并实际读取概念，再核对当前来源。",
        facts([("写入会话 ID", write.get("session_id")), ("新会话 ID", read.get("session_id")),
               ("读取记录路径", before.get("saved_path"))])
        + '<div class="checks">独立会话 ID ' + status(write.get("session_id") != read.get("session_id"))
        + ' 工具执行 ' + status(read.get("ok")) + '</div>' + tool_table(read) + answer_box(read)
        + '<div class="notice">长期记忆来自磁盘上的 OKF Markdown，不由启动器注入答案。来源哈希一致说明文件未变；历史测试结果不是新会话重新执行测试的证据。</div>',
        [names[1], names[3]]))

    stale_checks = stale.get("verification", {}).get("sources", [])
    stale_rows = "".join(f'<tr><td>{code(item.get("path"))}</td><td>{status(item.get("exists"), "存在", "缺失")}</td>'
                         f'<td>{status(item.get("matches"), "一致", "已变化")}</td></tr>'
                         for item in stale_checks if not item.get("matches"))
    panels.append(section(3, "memory-update", "pi-okf · 迁移后更新原概念", "通过原包 /okf-update 工作流，核对变化并实际执行新测试入口，更新同一个 Markdown 文件。",
        facts([("Markdown 保存路径", after.get("saved_path")),
               ("记录版本", f'v{original.get("version")} → v{refreshed.get("version")}'),
               ("当前测试命令", " ".join(refreshed.get("execution", {}).get("command", []))),
               ("实际执行结果", refreshed.get("execution", {}).get("counts")),
               ("更新前 / 后状态", f'{stale.get("verification", {}).get("status")} → {after.get("verification", {}).get("status")}')])
        + '<div class="checks">保存路径未变 ' + status(before.get("saved_path") == after.get("saved_path"))
        + ' 记录 ID 未变 ' + status(original.get("id") == refreshed.get("id")) + '</div>'
        + '<h3>更新前发现的来源变化</h3><table><thead><tr><th style="width:65%">来源</th><th>文件</th><th>核验</th></tr></thead>'
        + '<tbody>' + stale_rows + '</tbody></table>' + '<h3>更新后的来源</h3>' + memory_sources(after)
        + validation_box(after_validation, after.get("verification", {}))
        + concept_box(after) + answer_box(update), [names[2], names[4], names[5], "memory-after.md", "memory-validate-after.json"]))

    identities = index_check(build)
    sample = build.get("sample", {})
    metadata = sample.get("metadata", {})
    panels.append(section(4, "rag-build", "混合 RAG · 分块与索引持久化", "LlamaIndex 节点用于两路索引；真实中文 ONNX Embedding 与 BM25 共享来源。",
        reuse_notice + facts([("Embedding 模型", build.get("embedding", {}).get("model")),
               ("真实 Embedding", build.get("embedding", {}).get("real_embedding")),
               ("向量维度 / 节点数量", f'{build.get("dimension")} / {build.get("node_count")}'),
               ("Generation", build.get("generation")), ("实际索引路径", build.get("index_path")),
               ("建库用时", f'{build.get("build_seconds")} s'),
               ("实际向量化统计", build.get("embedding_metrics"))])
        + '<div class="checks">两路节点 ID 集合一致 ' + status(identities.get("same_nodes"))
        + f' <span>向量 {escape(identities.get("vector_nodes", "未知"))} / BM25 {escape(identities.get("bm25_nodes", "未知"))} 节点</span></div>'
        + '<h3>真实分块样例</h3>' + facts([("来源", metadata.get("file_path")),
               ("小节 / 行号", f'{metadata.get("heading")} / {metadata.get("start_line")}–{metadata.get("end_line")}'),
               ("来源 SHA-256", metadata.get("source_sha256")), ("节点 ID", sample.get("id_"))])
        + f'<pre class="json">{escape(sample.get("text", ""))}</pre>', [names[6]]))

    panels.append(section(5, "rag-query", "混合 RAG · 三路查询对比与回答", query.get("question", ""),
        reuse_notice + facts([("查询代次", query.get("generation")),
               ("检索参数", f'Top {query.get("top_k")}；各路候选 {query.get("candidate_k")}；RRF k={query.get("rrf_k")}')])
        + '<div class="notice">三路分数含义不同：向量相似度、BM25 分数、RRF 排名融合分，不能直接比较数值大小。</div>'
        + retrieval_columns(query) + answer_box(query) + citations(query, show_text=True)
        + '<div class="checks">引用编号合法 ' + status(query.get("validation", {}).get("citation_ids_valid"))
        + ' 分钟数有对应证据 ' + status(query.get("validation", {}).get("minute_claims_supported")) + '</div>'
        + '<p class="hash">自动核验范围：' + escape(query.get("validation", {}).get("scope", "未记录")) + '</p>', [names[7]]))

    updated_ids = index_check(rebuild)
    removed = set(rebuild.get("removed_node_ids", []))
    retrieved_ids = {hit["node_id"] for route in ("vector", "bm25", "rrf") for hit in requery.get(route, [])}
    panels.append(section(6, "rag-update", "混合 RAG · 有效期更新后的回答", "在作业资料副本中更新规则，同步重建两路索引，并用原问题重新查询。",
        reuse_notice + facts([("旧 Generation", build.get("generation")), ("新 Generation", rebuild.get("generation")),
               ("查询实际使用代次", requery.get("generation")),
               ("退出当前索引的旧节点", len(removed)),
               ("新索引路径", rebuild.get("index_path"))])
        + '<div class="checks">查询使用新代次 ' + status(requery.get("generation") == rebuild.get("generation"))
        + ' 两路旧节点排除 ' + status(updated_ids.get("old_nodes_excluded"))
        + ' 三路返回不含旧节点 ' + status(not bool(removed & retrieved_ids)) + '</div>'
        + answer_box(requery) + citations(requery, show_text=True)
        + '<div class="checks">引用编号合法 ' + status(requery.get("validation", {}).get("citation_ids_valid"))
        + ' 分钟数有对应证据 ' + status(requery.get("validation", {}).get("minute_claims_supported")) + '</div>'
        + '<p class="hash">旧代次文件可以保留用于审计；当前查询只通过 active 指针读取新代次。</p>', [names[8], names[9], "summary.json"]))

    overview = ('<div class="overview"><h1>作业四 · pi-okf 与混合检索 RAG</h1>'
                '<p>六项提交证据 · 基于真实执行回执生成</p>'
                f'<p>总体验收：{status(summary.get("passed"))}　运行目录：{code(run.name)}</p>'
                '<p>第一题使用 pi-okf Markdown 知识包；格式校验与来源/执行核验分开记录。</p>'
                '<p>截图保留完整卡片；原始模型回答与来源引用可在对应 JSON 中复核。</p></div>')
    deletion_html = ""
    if delete_validation:
        checks = summary.get("checks", {})
        deletion_html = ('<details class="raw"><summary>查看第四会话：精确删除与原生校验</summary>'
                         '<p>第四个独立会话删除临时 testing/delete-demo.md，并更新目录和日志；前三张截图保留写入、读取、更新证据。</p>'
                         '<div class="checks">临时概念已删除 ' + status(checks.get("memory_deleted_not_readable"))
                         + ' 会话测试概念保持完整 ' + status(checks.get("memory_delete_preserves_other_concepts")) + '</div>'
                         + '<p>原包校验只证明格式；删除范围和保留内容由独立检查核对。</p>'
                         + pretty(delete_validation)
                         + '<p><a href="memory-delete.jsonl">删除原始会话</a> · '
                           '<a href="memory-validate-delete.json">删除后原生校验</a></p></details>')
    summary_html = deletion_html + '<details class="raw"><summary>查看总体验收回执</summary>' + pretty(summary) + '</details>'
    document = ('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
                '<meta name="viewport" content="width=device-width, initial-scale=1">'
                '<title>作业四 · 真实验收证据</title><style>' + STYLE + '</style></head><body><main>'
                + overview + "".join(panels) + summary_html + '</main></body></html>')
    target = run / "report.html"
    target.write_text(document, encoding="utf-8")
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", required=True, type=Path)
    args = parser.parse_args()
    print(render(args.run.resolve()))
