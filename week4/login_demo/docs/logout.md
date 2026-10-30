# 退出会话

Python 样例通过 `app/session.py` 中的 `logout` 撤销会话，撤销后 `is_session_valid` 返回 `False`，即使固定到期时间尚未到达。

会话对象是不可变 dataclass。`logout` 返回带 `revoked_at` 的新对象，调用者应使用 `session = logout(session, now=...)` 保存结果。重复退出返回同一个已撤销对象，保留第一次撤销时间。

退出操作不会删除用户资料，也不会修改 TypeScript 服务的数据。当前 TypeScript HTTP 示例没有退出接口，不能把 Python 函数当成已经上线的 HTTP 路由。
