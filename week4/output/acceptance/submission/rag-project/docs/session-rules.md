# Python 教学样例会话规则

本文是 `app/session.py` 会话生命周期的权威业务规则，只适用于本目录新增的 Python 教学样例。

## 固定有效期

登录会话有效期为 **20 分钟**，从创建时间开始计算。配置来源是 `app/config.py` 的 `SESSION_TTL_SECONDS = 20 * 60`，单位为秒。

`create_session` 把创建时间和到期时间写入会话。读取或校验会话不会刷新到期时间，不采用滑动续期。

## 到期边界

有效时间区间是 `[created_at, expires_at)`：创建时有效，到期前有效，**恰好到期时无效**，到期后也无效。早于创建时间的检查结果为无效。

所有时间必须包含时区。测试使用显式时间，避免等待半小时或依赖机器时钟。

## 退出

退出会立即撤销会话。调用者必须保存 `logout` 返回的新会话对象；已经撤销的会话不能恢复有效。重复退出保持原撤销时间。

## 与 TypeScript 服务的边界

现有 `src/utils/token.ts` 的教学 token **没有 TTL**，Python 会话模块尚未接入 `POST /api/login` 或 `GET /api/profile`。不能据此声称现有 TypeScript 登录接口已支持 20 分钟到期。
