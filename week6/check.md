# 第六章实战作业验收记录

首轮于 2026-11-27 17:48:51 完成，停机重建后于 2026-11-27 17:52:21 完成复验，时间均为 UTC+8。Docker Engine 29.5.2、Docker Compose 5.8.0，容器架构为 linux/arm64。实测上游为 DeepSeek，传入厂商的模型 ID 为 `deepseek-v4-flash`，网关别名为 `deepseek-flash`。

## 四个宿主机入口

两轮都使用 `docker compose up -d --build`。`docker compose ps` 显示 `gateway`、`agent`、`prometheus`、`grafana` 均为 `healthy`。

| 服务 | 探针 | 首轮 HTTP 与响应 | 重建后 HTTP 与响应 |
|---|---|---|---|
| `gateway` | `http://127.0.0.1:4000/health/liveliness` | 200 · `"I'm alive!"` | 200 · `"I'm alive!"` |
| `agent` | `http://127.0.0.1:8080/health` | 200 · `{"status":"ok"}` | 200 · `{"status":"ok"}` |
| `prometheus` | `http://127.0.0.1:9090/-/healthy` | 200 · `Prometheus Server is Healthy.` | 200 · `Prometheus Server is Healthy.` |
| `grafana` | `http://127.0.0.1:8765/api/health` | 200 · `{"database":"ok","version":"12.4.5"}` | 200 · `{"database":"ok","version":"12.4.5"}` |

Grafana 首页两轮均返回 HTTP 302 并跳转到登录页，使用本地 `admin` 账号可登录。

## 网关和 Prometheus 抓取

网关直连 `POST /v1/chat/completions` 返回 HTTP 200，`finish_reason` 为 `stop`，耗用 96 Token。回复为“幂等是指同一个操作执行一次与执行多次所产生的效果相同。”

两轮网关 `/metrics` 带 Bearer 返回 200，无凭据返回 401。实际导出包括 `litellm_proxy_total_requests_metric_total` 和 `litellm_total_tokens_metric_total`。

| Job | 抓取 URL | 首轮 | 重建后 |
|---|---|---|---|
| `agent` | `http://agent:8080/metrics` | UP | UP |
| `gateway` | `http://gateway:4000/metrics` | UP | UP |
| `prometheus` | `http://localhost:9090/metrics` | UP | UP |

## Agent 终态与计数变化

首轮在网关直连结果已被抓取之后记录基线。两轮各只向 `POST /v1/runs` 发送一次 `tenant=demo` 请求，HTTP 均为 200。

首轮响应

```json
{
  "run_id": "64d79850-be5b-40fd-85e2-eb9aa48dc20d",
  "status": "completed",
  "output": "幂等是指同一个操作执行一次和执行多次，对系统状态或结果产生的影响相同。"
}
```

重建后响应

```json
{
  "run_id": "0549ee63-e03a-4fd7-be1a-6d39490e23fe",
  "status": "completed",
  "output": "幂等是指同一个操作执行一次和执行多次所产生的效果相同。"
}
```

| PromQL | 首轮请求前后 | 重建后请求前后 |
|---|---|---|
| `sum(last_over_time(litellm_proxy_total_requests_metric_total{job="gateway",requested_model="deepseek-flash"}[30s]))` | 1 → 2 | 无样本 → 1 |
| `sum(last_over_time(agent_runs_total{job="agent"}[30s]))` | 无样本 → 1 | 无样本 → 1 |

两轮都在 Agent 响应后约 14 秒查到两侧计数增长。重建后的 Agent `/metrics` 实际样本如下。

```text
agent_runs_total{status="completed",tenant="demo"} 1
agent_run_duration_ms_sum{status="completed"} 1018.5904320000045
agent_run_duration_ms_count{status="completed"} 1
```

## Grafana 面板与重建结果

Grafana 两轮均自动加载看板 `week6-pi-agent`，经自动配置的数据源 `http://prometheus:9090` 查询到以下值。

| 面板 | 首轮 | 重建后 |
|---|---:|---:|
| 网关请求数 | 2 | 1 |
| 网关 Token 用量 | 225 | 109 |
| Agent 运行数 | 1 | 1 |
| Agent 平均运行耗时 | 1047.7 ms | 1018.6 ms |

重建后从浏览器登录 Grafana，选择覆盖本轮请求的最近 15 分钟。截图中四个面板均有非零值。

![重建后的 Grafana PI Agent 运行监控，四个面板均有非零数据](evidence/grafana.png)

使用 `docker compose down` 停止服务，再以同一条启动命令构建启动。`week6_prometheus-data` 和 `week6_grafana-data` 的创建时间均保留。用首轮查询时间重查历史样本，网关仍为 2，Agent 仍为 1，与首轮请求后的值一致。

## 凭据隔离和构建检查

- 四个发布端口都绑定在 `127.0.0.1`，三个服务的配置挂载为只读。另用四个自定义宿主机端口验证了 Compose 映射，容器端口保持为 4000、8080、9090、8765。

- 检查四个容器的运行配置，厂商 `UPSTREAM_API_KEY` 只进入 `gateway`。Agent 取得 `GATEWAY_API_KEY`，通过网关鉴权。Prometheus 的 Bearer 文件由 UID/GID `65534` 持有，模式 `0400`，三个抓取任务均为 `UP`。

- 检查 Dockerfile、Agent 镜像环境和构建历史，未发现本轮使用的密钥值。用单独的构建阶段验证了可复制的上下文，仅包含 `Dockerfile`、`package.json`、`package-lock.json`、`src/pi.mjs`、`src/server.mjs`。`.env` 模式为 `0600`，并已验证 Git 忽略 `.env` 和本地密钥目录。

- Agent 容器 `id -u` 返回 `1000`，构建复用依赖安装层。`promtool check config` 通过。

- 在隔离容器中验证了非法 JSON、缺少 `tenant`、超大请求和上游超时，分别返回 `400`、`400`、`413`、`504`。超时取消上游请求，且失败运行计数与耗时各记录一次。
