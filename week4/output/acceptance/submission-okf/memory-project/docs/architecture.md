# 示例架构与来源

`login_demo` 包含两个独立教学部分。

TypeScript HTTP 示例由 `src/server.ts` 启动，通过 `src/app.ts` 挂载路由；`src/routes/login.ts` 调用 `src/services/auth-service.ts`；后者通过 `src/repositories/user-repository.ts` 访问 `src/db/database.ts` 中的内存表。登录后的 profile 路由通过 `src/middleware/auth-middleware.ts` 处理身份解析。

Python 会话示例位于 `app/`。`app/config.py` 定义会话有效期；`app/session.py` 定义创建、有效性判断和退出行为；`tests/auth/test_session.py` 验证其边界。

这两个部分没有运行时调用关系。课程 RAG 可以检索它们，但回答需要区分适用范围，并引用当前文件。项目文档用于解释业务规则，代码用于确认实现，测试用于证明边界行为。
