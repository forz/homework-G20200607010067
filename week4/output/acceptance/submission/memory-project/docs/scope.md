# 教学范围与数据边界

本项目用于代码理解、RAG 检索和 memory 更新演示。会话问题应区分新增的 Python 样例与原有 TypeScript 登录服务。

Python 模块只保存用户标识、创建时间、到期时间和可选的撤销时间；不保存密码，不签发访问 token，不连接数据库。

RAG 引用需要包含当前文件路径与行号。有关有效期的事实以 `docs/session-rules.md` 和 `app/config.py` 为准；测试执行路径以 `docs/testing.md` 及实际目录为准。

历史 memory 可以保存定位线索或经验证的项目规则，但代码或文档更新后必须重新核对来源。项目文档中的事实不能自动解释为 Agent 用户偏好，业务会话也不是 Agent 的长期 memory。
