---
type: Fact
title: 会话测试入口与最近一次执行证据
description: login_demo 项目会话测试的当前路径、运行命令、来源快照与一次通过执行的元数据。
tags: [testing, session, pytest, evidence]
generated: { by: process:pi-okf, at: 2026-10-29T09:54:38.927821+00:00 }
sources:
  - id: docs-testing
    resource: file:///Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/submission-okf/memory-project/docs/testing.md
    title: Python 会话测试命令
  - id: tests-session
    resource: file:///Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/submission-okf/memory-project/tests/test_session.py
    title: 会话边界测试文件
  - id: app-session
    resource: file:///Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/submission-okf/memory-project/app/session.py
    title: 会话模块实现
  - id: app-config
    resource: file:///Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/submission-okf/memory-project/app/config.py
    title: 有效期配置
project_id: 1288f0b58cefc708c4e83c3d
project_root: /Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/output/acceptance/submission-okf/memory-project
record_id: session-tests
revision: 1
test_entry: tests/test_session.py
test_command: python -m pytest tests/test_session.py -q
source_snapshots:
  - path: app/config.py
    sha256: a13fb02a2e797ca0182f3ca9d08f1d6676bf92c5a0bb7560a48442aeaf6ae3e3
    checked_at: 2026-10-29T09:54:38.757785+00:00
  - path: app/session.py
    sha256: 088a15818cae21b4a54e040afabbebef1122d2e82bac8d4ead7d520e085626ad
    checked_at: 2026-10-29T09:54:38.758820+00:00
  - path: docs/testing.md
    sha256: 66e7abad158c2bf6550ca6afde08cd04f5c235b1da8db85a8501865ed4e5e533
    checked_at: 2026-10-29T09:54:38.758954+00:00
  - path: tests/test_session.py
    sha256: c87d720b4900f7831e8b1497481e37b08e9aa58803473ed21a6ef8011d073b39
    checked_at: 2026-10-29T09:54:38.759288+00:00
execution:
  command:
    - python
    - "-m"
    - pytest
    - tests/test_session.py
    - "-q"
  executed_argv:
    - /Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/.venv/bin/python
    - "-m"
    - pytest
    - tests/test_session.py
    - "-q"
    - "-p"
    - no:cacheprovider
  python_executable: /Users/bytedance/code/go/src/github.com/homework-G20200607010067/week4/.venv/bin/python
  started_at: 2026-10-29T09:54:38.759436+00:00
  finished_at: 2026-10-29T09:54:38.927821+00:00
  duration_seconds: 0.168
  returncode: 0
  counts:
    passed: 15
  stdout_sha256: 1aa0e6caf9f33dae52c8c56058df9666e2b8795ea6b3a4f00624fbb9ddb06445
  stderr_sha256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
  verification_scope: Only the documented pytest command against these source snapshots
receipt_path: evidence/test-2370544acb5a4fe1851578e593d91613.json
---

# 当前测试路径与命令

- 测试入口：`tests/test_session.py`
- 模块实现：`app/session.py`
- 有效期配置：`app/config.py`
- 在项目根目录（即本 bundle 的上级目录）执行：`python -m pytest tests/test_session.py -q`
- 说明来源：`docs/testing.md`。[^docs-testing]

命令与入口均来自当前版本的 `docs/testing.md`，不是历史记忆。

# 最近一次执行证据

由 `session_evidence capture` 实际执行文档化的 pytest 命令，返回 `returncode: 0`，`counts.passed: 15`，耗时 `0.168` 秒。
执行时间为 `2026-10-29T09:54:38.759436+00:00` 至 `2026-10-29T09:54:38.927821+00:00`。
证据回执位于项目根目录下的 `evidence/test-2370544acb5a4fe1851578e593d91613.json`。

`source_snapshots` 记录了 `app/config.py`、`app/session.py`、`docs/testing.md`、`tests/test_session.py` 四个来源的 sha256 与检查时间；
这些快照是本次执行所依据的确切文件版本。[^tests-session] [^app-session] [^app-config]

# 来源

- `docs/testing.md`：测试命令、运行前置条件与用例覆盖范围。
- `tests/test_session.py`：用例清单本身，包括 30 分钟有效期、创建前/创建时/到期前后边界、读取不续期、立即退出、重复退出、到期后退出、空用户标识与时区校验。[^tests-session]
- `app/session.py`、`app/config.py`：被测实现的来源，本概念不复制其逻辑细节。

# 验证范围与下次必须重新核对

- 验证范围仅限 `execution.verification_scope` 所述：对上述来源快照运行文档化的 pytest 命令。这不等同于对其他入口、其他环境或 TypeScript 服务的验证。
- 通过结果只对 `revision: 1` 及对应快照哈希成立。
- 下次使用前必须重新核对：`docs/testing.md` 是否仍描述同一入口与命令、`tests/test_session.py` 是否存在且哈希未变、`app/session.py` 与 `app/config.py` 是否被修改。任一哈希变化即应重新执行 `session_evidence capture`，而不是沿用本条记录。
- 重新核对方式：对当前来源调用 `session_evidence verify`。格式校验通过不等于事实验证通过。

[^docs-testing]: Python 会话测试命令（`docs/testing.md`）
[^tests-session]: 会话边界测试文件（`tests/test_session.py`）
[^app-session]: 会话模块实现（`app/session.py`）
[^app-config]: 有效期配置（`app/config.py`）
