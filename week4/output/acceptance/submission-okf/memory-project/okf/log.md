# Bundle Update Log

## 2026-10-29

- **Creation**: 初始化 bundle 根 `index.md` 与 `log.md`。
- **Creation**: 新增 [会话测试入口与最近一次执行证据](/testing/session-tests.md)，记录 `docs/testing.md` 声明的 pytest 命令、来源快照哈希与一次实际执行回执（`returncode: 0`，15 个用例通过）。
- **Creation**: 新增删除验收临时概念（`okf/testing/delete-demo.md`，已于同日删除），仅用于删除验收，没有后续保留价值。
- **Update**: 会话测试入口从 `tests/test_session.py` 迁移到 `tests/auth/test_session.py`，`docs/testing.md` 已同步更新。
- **Update**: 重写 [会话测试入口与最近一次执行证据](/testing/session-tests.md) 到 `revision: 2`：当前命令为 `python -m pytest tests/auth/test_session.py -q`，`sources` 指向新的真实来源路径，`generated` 更新为本次执行完成时间。
- **Execution**: `session_evidence capture` 实际运行新命令，`returncode: 0`，15 个用例通过，耗时 0.149 秒，回执 `evidence/test-88fbaa8ac54040d8b5154b03adf49ac2.json`。
- **Migration note**: 旧入口 `tests/test_session.py` 仅保留在该概念的“历史说明”小节，不再作为当前入口。
- **Deprecation**: 删除 `okf/testing/delete-demo.md`（删除验收临时概念，无保留价值）。删除前已读取该文件并核对 SHA-256 `28906e3b67eb4fd0686ec93702e6ad0bb11e3056c63820486c012d17a622d4ef`，通过 `remove_knowledge_file` 精确删除；同步移除根 `index.md` 中的对应链接。会话测试入口与最近一次执行证据概念（`okf/testing/session-tests.md`）未改动。

## Questions for maintainers

- **Question (2026-10-29)**: `docs/testing.md` 未声明测试执行环境之外的其他已注册测试入口（例如 TypeScript 服务测试），因此本 bundle 未记录它们；如需覆盖，请补充来源文档。
