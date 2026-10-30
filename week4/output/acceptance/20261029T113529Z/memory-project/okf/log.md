# Bundle Update Log

## 2026-10-29

* **Deprecation**: 删除已确认无保留价值的临时概念 `okf/testing/delete-demo.md`（SHA-256 `5daaaa39cb18b272ef1f022133bfe762a7c48b864a4b35a348895c779894b7d8`），并移除根索引中的对应条目；临时概念不得被 [会话测试入口与执行证据](/testing/session-tests.md) 引用，长期记忆完整保留。
* **Decision**: 删除阶段只删除上述临时概念，`/testing/session-tests.md`、`index.md` 的其余条目与 `log.md` 的历史条目均不修改。
* **Update**: 会话测试迁移至 `tests/auth/test_session.py`，`docs/testing.md` 同步更新；[会话测试入口与执行证据](/testing/session-tests.md) 更新为 revision 2，当前命令改为 `python -m pytest tests/auth/test_session.py -q`，并以新回执 `evidence/test-a0229c5e5bab45babc0fb05a4ffdd854.json`（返回码 0，15 个用例通过）替换执行元数据。旧入口 `tests/test_session.py` 仅保留为正文历史说明。
* **Creation**: 建立会话测试长期记忆 [会话测试入口与执行证据](/testing/session-tests.md)，记录 `docs/testing.md` 的命令、`tests/test_session.py` 用例范围，以及 `session_evidence capture` 的实际执行回执（返回码 0，15 个用例通过，revision 1）。
* **Decision**: 本 bundle 当前只维护 `/testing/session-tests.md` 作为长期知识；不创建 `testing/index.md`。
* **Creation**: 新增删除验收用临时概念 `okf/testing/delete-demo.md`，仅由根索引与本日志引用；该概念已于同日删除（见上方 Deprecation 条目）。
* **Decision**: 测试命令与来源须以当前 `docs/testing.md` 和来源快照 sha256 为准，历史记忆不得覆盖当前文档。

## Questions for maintainers

Add facts that could not be verified from the available sources here. Do not guess.
