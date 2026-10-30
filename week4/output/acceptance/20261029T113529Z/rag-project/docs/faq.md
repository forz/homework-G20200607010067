# 会话 FAQ

## 登录后多久失效？

Python 教学会话创建后 20 分钟失效，规则见 `docs/session-rules.md`，配置见 `app/config.py`。现有 TypeScript token 没有到期机制，这个结论不能直接用于 HTTP 示例。

## 持续访问会延长会话吗？

不会。Python 示例采用固定到期时间。每次 `is_session_valid` 只检查，不更新 `expires_at`。

## 可以用旧测试命令吗？

先检查当前 `docs/testing.md`。测试路径可能在演示副本中迁移，历史命令只作为查找线索，不能当作当前路径的依据。

## 重启后会话还在吗？

Python 示例只返回内存对象，没有数据库或缓存持久化，也没有跨进程会话恢复能力。Agent 自己的 memory 是另一套系统，不等同于业务登录会话。
