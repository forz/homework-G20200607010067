---
type: Fact
title: 会话测试入口与执行证据
description: login_demo 项目的会话边界测试入口、运行命令、已验证来源快照与验证范围。
tags: [testing, session, pytest, evidence]
generated: { by: process:pi-okf, at: 2026-10-29T11:36:14.693997+00:00 }
sources:
  - id: docs-testing
    resource: file:///Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/20261029T113529Z/memory-project/docs/testing.md
    title: docs/testing.md — Python 会话测试命令
  - id: tests-session
    resource: file:///Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/20261029T113529Z/memory-project/tests/auth/test_session.py
    title: tests/auth/test_session.py — 会话边界测试用例
  - id: app-session
    resource: file:///Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/20261029T113529Z/memory-project/app/session.py
    title: app/session.py — 会话模块实现
  - id: app-config
    resource: file:///Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/20261029T113529Z/memory-project/app/config.py
    title: app/config.py — 会话有效期配置
project_id: 13606cfefd568362641b942b
project_root: /Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/20261029T113529Z/memory-project
record_id: session-tests
revision: 2
test_entry: tests/auth/test_session.py
test_command: python -m pytest tests/auth/test_session.py -q
source_snapshots:
  - path: app/config.py
    sha256: a13fb02a2e797ca0182f3ca9d08f1d6676bf92c5a0bb7560a48442aeaf6ae3e3
    checked_at: 2026-10-29T11:36:14.575846+00:00
  - path: app/session.py
    sha256: 088a15818cae21b4a54e040afabbebef1122d2e82bac8d4ead7d520e085626ad
    checked_at: 2026-10-29T11:36:14.576461+00:00
  - path: docs/testing.md
    sha256: 7f6b78f078e7e7e1b15bab1b4d4dc46d784dcf222a7fa8965b5f4f736bbed233
    checked_at: 2026-10-29T11:36:14.576586+00:00
  - path: tests/auth/test_session.py
    sha256: c87d720b4900f7831e8b1497481e37b08e9aa58803473ed21a6ef8011d073b39
    checked_at: 2026-10-29T11:36:14.583312+00:00
execution:
  command:
    - python
    - -m
    - pytest
    - tests/auth/test_session.py
    - -q
  executed_argv:
    - /Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/.venv/bin/python
    - -m
    - pytest
    - tests/auth/test_session.py
    - -q
    - -p
    - no:cacheprovider
  python_executable: /Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/.venv/bin/python
  started_at: 2026-10-29T11:36:14.586370+00:00
  finished_at: 2026-10-29T11:36:14.693997+00:00
  duration_seconds: 0.108
  returncode: 0
  counts:
    passed: 15
  stdout_sha256: 1aa0e6caf9f33dae52c8c56058df9666e2b8795ea6b3a4f00624fbb9ddb06445
  stderr_sha256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
  verification_scope: Only the documented pytest command against these source snapshots
receipt_path: evidence/test-a0229c5e5bab45babc0fb05a4ffdd854.json
---

# 当前测试入口

项目根目录（当前工作目录）为 `/Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/20261029T113529Z/memory-project`。
在该目录下执行：

```bash
python -m pytest tests/auth/test_session.py -q
```

- 测试文件：`tests/auth/test_session.py`
- 模块实现：`app/session.py`
- 有效期配置：`app/config.py`
- 文档来源：`docs/testing.md`

以上路径与命令取自 `docs/testing.md` 的被校验快照（sha256 `7f6b78f0…bbed233`），并在本次实际执行中通过。测试文件已迁移到 `tests/auth/` 子目录，命令必须带该子路径。

# 运行前提

- 需要 Python 3.9 或更新版本，在虚拟环境中安装 `pytest`。
- 测试不依赖 TypeScript 服务、网络服务、API Key 或真实账户。

本次实际执行使用的解释器为 `/Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/.venv/bin/python`，附加了 `-p no:cacheprovider`。

# 覆盖的用例范围

测试文件覆盖固定 30 分钟有效期、创建前、创建时、到期前一秒、恰好到期、到期后一秒、读取不续期、立即退出、重复退出、到期后退出，以及时区和空用户标识校验。

对应实现语义：有效性使用半开区间 `[created_at, expires_at)`；`logout` 返回撤销副本，重复调用幂等；`logout` 早于创建时间抛出 `ValueError`；无时区时间戳与空白用户标识均被拒绝（`app/session.py`、`app/config.py`）。

# 来源

- `docs/testing.md`：测试命令与前提说明
- `tests/auth/test_session.py`：测试用例本身
- `app/session.py`：被测会话模块
- `app/config.py`：有效期配置

脚本来源以 `sources[].resource` 的 `file://` 绝对 URI 记录；各来源的实际内容指纹见 `source_snapshots`。

# 历史说明

迁移前（`revision: 1`）的入口为 `tests/test_session.py`，命令为 `python -m pytest tests/test_session.py -q`。该路径已由 `tests/auth/test_session.py` 取代，仅作历史记录，不再是当前入口。

# 执行与验证范围

本次 `session_evidence capture` 已真实执行上述命令：

| 项目 | 值 |
| --- | --- |
| 开始时间 | 2026-10-29T11:36:14.586370+00:00 |
| 结束时间 | 2026-10-29T11:36:14.693997+00:00 |
| 返回码 | 0 |
| 通过用例数 | 15 |
| 证据回执 | `evidence/test-a0229c5e5bab45babc0fb05a4ffdd854.json`（相对项目根目录） |

回执路径 `receipt_path` 为项目内证据文件，不属于本 bundle 概念，正文仅以代码文本记录。

验证范围限于：仅对上述来源快照执行文档所载的 pytest 命令。它不证明未列出的其他测试、TypeScript 服务或端到端流程，也不构成对业务语义的人工评审。

# 下次必须重新核对

- 运行前重读 `docs/testing.md`，确认测试入口与命令未改变；历史记忆中的命令不得覆盖当前文档。
- 比对 `source_snapshots` 中各文件的 sha256；任一文件变化即需重新执行测试并更新本概念。
- 若测试文件再次迁移，先读取当前版本的文档与目录，再执行对应命令。
- 本概念记录的是 `revision: 2` 的状态；变更后需以新的证据回执整体替换元数据，不得手工改写 `revision`、`receipt_path`、`source_snapshots`、`execution`。
