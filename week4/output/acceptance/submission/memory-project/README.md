# Login Demo

该目录保留原有 TypeScript 登录服务，并增加独立的 Python 会话教学样例，供作业四进行 RAG 检索和 memory 更新演示。两部分尚未集成。

## TypeScript 登录服务

- `src/routes/login.ts`: 登录入口，`POST /api/login`
- `src/services/auth-service.ts`: 登录业务逻辑
- `src/repositories/user-repository.ts`: 用户查询
- `src/db/database.ts`: 模拟数据库访问，明确访问 `users` 表
- `src/middleware/auth-middleware.ts`: 认证中间件
- `src/utils/password.ts`: 密码校验
- `src/utils/token.ts`: token 签发与校验

启动方式（Node.js 与 npm 已安装）：

```bash
npm ci --ignore-scripts
npm run build
npm start
```

服务监听 `http://localhost:3001`。健康检查为 `GET /health`，受保护接口为 `GET /api/profile`。这个示例使用内存数据与简化密码、token 逻辑；当前 TypeScript token 没有 TTL。

## Python 会话教学样例

- `app/config.py`：固定会话有效期 `SESSION_TTL_SECONDS = 30 * 60`。
- `app/session.py`：创建会话、检查有效期、退出撤销；恰好到期即无效。
- `tests/auth/test_session.py`：覆盖到期、退出和时间边界。
- [会话规则](docs/session-rules.md)：权威业务规则与适用范围。
- [测试命令](docs/testing.md)：当前版本的执行入口。
- [架构](docs/architecture.md)、[FAQ](docs/faq.md)、[退出行为](docs/logout.md)、[范围](docs/scope.md)：RAG 检索资料。

在 `login_demo` 目录执行（Python 3.9 或更新版本）：

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install pytest
python -m pytest tests/auth/test_session.py -q
```

调用示例不需要真实账户或凭证：

```python
from datetime import datetime, timedelta, timezone

from app.session import create_session, is_session_valid, logout

start = datetime(2026, 1, 1, tzinfo=timezone.utc)
session = create_session("example-user", now=start)
assert is_session_valid(session, now=start + timedelta(minutes=29))
assert not is_session_valid(session, now=start + timedelta(minutes=30))
session = logout(session, now=start + timedelta(minutes=5))
assert not is_session_valid(session, now=start + timedelta(minutes=5))
```

Python 会话规则没有接入 TypeScript HTTP 登录流程。演示脚本如需修改 TTL 或迁移测试文件，应在项目副本中操作；本目录保留初始 30 分钟配置与 `tests/auth/test_session.py` 路径。
