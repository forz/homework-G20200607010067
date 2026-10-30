"""Exercise pi's actual grep with the caller's rg removed from PATH."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")
HELPER = (ROOT / "scripts/prepare_pi_tools.mjs").as_uri()


def node(source, tmp_path, *, path=""):
    assert NODE, "Node.js is required by the pi runtime"
    return subprocess.run(
        [NODE, "--input-type=module", "-e", source], cwd=ROOT,
        env={"PATH": path, "HOME": str(tmp_path), "PI_OFFLINE": "1", "PI_SKIP_VERSION_CHECK": "1"},
        text=True, capture_output=True, timeout=30,
    )


def test_cached_rg_survives_missing_caller_path_and_runs_native_grep(tmp_path):
    binary = ROOT / ".runtime/pi-tools/bin" / ("rg.exe" if os.name == "nt" else "rg")
    if not binary.is_file():
        pytest.skip("Prepare real ripgrep first: node scripts/prepare_pi_tools.mjs")
    system_bin = tmp_path / "initial-path"
    system_bin.mkdir()
    original = system_bin / binary.name
    shutil.copy2(binary, original)
    cache = tmp_path / "cache"
    prepared = node(
        f'import {{ preparePiTools }} from {json.dumps(HELPER)};'
        f'console.log(JSON.stringify(await preparePiTools({{cacheRoot:{json.dumps(str(cache))}}})));',
        tmp_path, path=str(system_bin),
    )
    assert prepared.returncode == 0, prepared.stderr
    first = json.loads(prepared.stdout)
    assert Path(first["rg_path"]).is_file()
    assert Path(first["rg_path"]) != original
    original.unlink()
    project = tmp_path / "project"
    (project / "okf").mkdir(parents=True)
    (project / "okf/session-tests.md").write_text("session-tests: actual Markdown knowledge\n")
    grep_module = (ROOT / "node_modules/@earendil-works/pi-coding-agent/dist/core/tools/grep.js").as_uri()
    result = node(f"""
        import {{ preparePiTools }} from {json.dumps(HELPER)};
        process.env.PI_CODING_AGENT_DIR = {json.dumps(str(tmp_path / 'fresh-session'))};
        const {{ createGrepToolDefinition }} = await import({json.dumps(grep_module)});
        const grep = createGrepToolDefinition({json.dumps(str(project))});
        let missing = false;
        try {{ await grep.execute('before', {{pattern:'session-tests',path:'okf'}}); }}
        catch (error) {{ missing = error.message.includes('ripgrep (rg) is not available'); }}
        if (!missing) throw new Error('The control must reproduce missing rg');
        const prepared = await preparePiTools({{cacheRoot:{json.dumps(str(cache))}}});
        process.env.PATH = prepared.bin_dir;
        const result = await grep.execute('after', {{pattern:'session-tests',path:'okf'}});
        console.log(JSON.stringify({{prepared,result}}));
    """, tmp_path)
    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)
    assert data["prepared"]["sha256"] == first["sha256"]
    assert "actual Markdown knowledge" in data["result"]["content"][0]["text"]


def test_missing_rg_offline_fails_before_model_start(tmp_path):
    result = node(
        f'import {{ preparePiTools }} from {json.dumps(HELPER)};'
        f'await preparePiTools({{cacheRoot:{json.dumps(str(tmp_path / "empty-cache"))}}});',
        tmp_path,
    )
    assert result.returncode != 0
    assert "rg" in result.stderr.lower()
    assert "offline" in result.stderr.lower() or "离线" in result.stderr
    assert not (tmp_path / "empty-cache/bin/rg").exists()


def test_invalid_cached_binary_is_not_treated_as_ready(tmp_path):
    cache = tmp_path / "bad-cache"
    (cache / "bin").mkdir(parents=True)
    binary = cache / "bin" / ("rg.exe" if os.name == "nt" else "rg")
    binary.write_text("not a working ripgrep executable\n")
    result = node(
        f'import {{ preparePiTools }} from {json.dumps(HELPER)};'
        f'await preparePiTools({{cacheRoot:{json.dumps(str(cache))}}});', tmp_path,
    )
    assert result.returncode != 0
    assert "rg" in result.stderr.lower()


def test_disposable_concept_cannot_create_a_dangling_durable_reference(tmp_path):
    guard = str(ROOT / "pi_extensions/okf-guard.ts")
    result = node(f"""
        import assert from 'node:assert/strict';
        import {{ createJiti }} from 'jiti';
        const {{ createPolicy }} = await createJiti(import.meta.url).import({json.dumps(guard)});
        for (const phase of ['init', 'update']) {{
            const policy = createPolicy({json.dumps(str(tmp_path))}, phase);
            const link = '[temporary](/testing/delete-demo.md)';
            assert.throws(() => policy.check('write', {{path:'okf/testing/session-tests.md',content:link}}), /must not reference/);
            assert.throws(() => policy.check('edit', {{path:'okf/testing/session-tests.md',newText:link}}), /must not reference/);
            policy.check('write', {{path:'okf/index.md',content:link}});
            policy.check('write', {{path:'okf/testing/session-tests.md',content:'Persistent test knowledge'}});
        }}
        const deletion = createPolicy({json.dumps(str(tmp_path))}, 'delete');
        assert.throws(() => deletion.check('edit', {{path:'okf/testing/session-tests.md',newText:''}}), /delete phase/);
    """, tmp_path)
    assert result.returncode == 0, result.stderr
