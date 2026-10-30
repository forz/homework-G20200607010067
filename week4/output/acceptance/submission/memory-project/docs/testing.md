# Python 会话测试命令

在 `login_demo` 目录执行：

```bash
python -m pytest tests/auth/test_session.py -q
```

这是当前版本的会话测试入口。测试文件为 `tests/auth/test_session.py`，模块实现为 `app/session.py`，有效期配置为 `app/config.py`。

先使用 Python 3.9 或更新版本创建虚拟环境，并在环境中安装 `pytest`。测试不依赖 TypeScript 服务、网络服务、API Key 或真实账户。

用例覆盖固定 30 分钟有效期、创建前、创建时、到期前一秒、恰好到期、到期后一秒、读取不续期、立即退出、重复退出、到期后退出，以及时区和空用户标识校验。

如果测试文件在其他版本发生迁移，应先读取当前版本的本文件与文件目录，再执行对应命令；历史 memory 中的命令不应覆盖当前文档。
