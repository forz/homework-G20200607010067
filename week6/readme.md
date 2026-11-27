# 第六章实战作业 · Docker Compose 部署 PI Agent

从 `week6/` 一次启动 LiteLLM、PI Agent、Prometheus 和 Grafana。真实请求与重建复验记录见 [check.md](check.md)。

```mermaid
flowchart LR
    A[PI Agent] -->|Chat Completions| G[LiteLLM 网关]
    G -->|OpenAI 兼容 API| U[上游模型]
    P[Prometheus] -->|抓取 agent:8080/metrics| A
    P -->|Bearer 抓取 gateway:4000/metrics| G
    F[Grafana] -->|查询 prometheus:9090| P
```

## 依赖和端口

需要 Docker Engine、支持环境变量来源 secrets 的 Docker Compose、`curl`、`jq` 和浏览器。Node 和 npm 随 Agent 镜像安装，验收机器只需具备拉取镜像、安装依赖和访问上游的网络条件。实测使用 Docker Engine 29.5.2、Docker Compose 5.8.0。

| 服务 | 版本 | 容器端口 | 宿主机默认入口 | `.env` 端口变量 |
|---|---|---:|---|---|
| `gateway` | LiteLLM `1.110.4` | 4000 | `http://127.0.0.1:4000` | `GATEWAY_PORT` |
| `agent` | PI `0.87.1`、Node `22.23.5`、Prometheus JS Client `0.16.1` | 8080 | `http://127.0.0.1:8080` | `AGENT_PORT` |
| `prometheus` | Prometheus `3.5.3` | 9090 | `http://127.0.0.1:9090` | `PROMETHEUS_PORT` |
| `grafana` | Grafana `12.4.5` | 8765 | `http://127.0.0.1:8765` | `GRAFANA_PORT` |

四个端口均绑定宿主机 `127.0.0.1`。若课程 Eval 后端占用了 `8765`，将 `GRAFANA_PORT` 改为 `8766`。同一项目网络内使用服务名和上表的固定容器端口。

## 配置与接口

在 `week6/` 执行以下命令，然后编辑 `.env`。

```bash
[ -f .env ] || (umask 077 && cp .env.example .env)
```

| 配置 | 填写方法 |
|---|---|
| `UPSTREAM_API_KEY` | OpenAI 兼容厂商的有效 API Key，模板默认使用 DeepSeek。 |
| `UPSTREAM_API_BASE`、`UPSTREAM_MODEL` | 按厂商文档填写 Chat Completions 的基础地址和模型 ID。默认 `https://api.deepseek.com`、`deepseek-flash`。模型 ID 直接填厂商名称，Compose 为 LiteLLM 加 `openai/` 前缀。 |
| `LITELLM_MASTER_KEY` | 独立生成以 `sk-` 开头的本地网关密钥，例如执行 `printf 'sk-%s\n' "$(openssl rand -hex 24)"`。 |
| `GRAFANA_ADMIN_PASSWORD` | 填写独立的 Grafana 密码。首次启动以用户 `admin` 登录。已有 Grafana 数据卷保留数据库中的登录设置。 |
| `AGENT_RUN_TIMEOUT_MS` | Agent 同步执行超时，默认 `90000` 毫秒。 |

网关对外的逻辑模型名固定为 `deepseek-flash`。厂商 Key 只进入 `gateway`。Agent 将网关密钥作为 `GATEWAY_API_KEY` 读取，Prometheus 以运行用户可读的 `/run/secrets/gateway_token` 读取同一个 Bearer token。Compose 将 Grafana 密码映射到 `GF_SECURITY_ADMIN_PASSWORD`。

| 服务 | 接口 | 用途 |
|---|---|---|
| 网关 | `GET /health/liveliness` | 进程健康探针。 |
| 网关 | `POST /v1/chat/completions`、`GET /metrics` | 使用网关 Bearer token，分别获取真实模型回复和 `litellm_*` 指标。 |
| Agent | `GET /health` | 返回 `{"status":"ok"}`。 |
| Agent | `POST /v1/runs` | 接收 JSON `input` 和 `tenant`。两者均为非空字符串，`tenant` 去除首尾空白后最长 64 个字符，请求体最大 64 KiB。同步返回 `run_id`、`status` 和 `output`。 |
| Agent | `GET /metrics` | 导出终态运行计数和耗时直方图。 |

Agent 成功时返回 HTTP `200` 和 `completed`，模型失败时返回 `502`，Agent 超时时返回 `504`。失败响应保留 `run_id`，`status` 为 `failed`，`output` 为 `null`。每次运行创建独立的 PI 内存会话。Prometheus 和 Grafana 分别将数据保存在 `prometheus-data` 和 `grafana-data` 命名卷里。

## 手动验收

以下代码块按顺序在同一个 shell 执行。命令通过 Compose 获取映射地址，改过宿主机端口也可直接使用。

### 1. 一键启动并检查四个入口

```bash
docker compose up -d --build
docker compose ps

GATEWAY_URL="http://$(docker compose port gateway 4000)"
AGENT_URL="http://$(docker compose port agent 8080)"
PROM_URL="http://$(docker compose port prometheus 9090)"
GRAFANA_URL="http://$(docker compose port grafana 8765)"

curl -fsS -w '\nHTTP %{http_code}\n' "$GATEWAY_URL/health/liveliness"
curl -fsS -w '\nHTTP %{http_code}\n' "$AGENT_URL/health"
curl -fsS -w '\nHTTP %{http_code}\n' "$PROM_URL/-/healthy"
curl -fsS -w '\nHTTP %{http_code}\n' "$GRAFANA_URL/api/health"
```

`docker compose ps` 的四个服务应全部为 `healthy`。若 Grafana 仍在初始化，等数秒后重新查看。四条探针都应返回 `200`，Agent 应返回 `status: ok`，Grafana 应返回 `database: ok`。在浏览器打开 `$GRAFANA_URL` 应看到登录页或 Grafana 首页。

### 2. 直连网关，检查指标端点与 targets

```bash
printf '输入 .env 中的 LITELLM_MASTER_KEY：'
IFS= read -rs LITELLM_MASTER_KEY
printf '\n'

curl -fsS --max-time 90 "$GATEWAY_URL/v1/chat/completions" \
  -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model":"deepseek-flash","messages":[{"role":"user","content":"用一句话说明什么是幂等"}],"max_tokens":4096}' \
  | jq -e '.choices[0] | select(.message.content | type == "string" and test("\\S")) | {finish_reason, reply: .message.content}'

curl -fsSL -H "Authorization: Bearer $LITELLM_MASTER_KEY" "$GATEWAY_URL/metrics" \
  | awk '/^litellm_(proxy_total_requests_metric|total_tokens_metric)_total/ {sub(/\{.*/, "", $1); print $1, $NF}'
curl -fsS "$AGENT_URL/metrics"

curl -fsS "$PROM_URL/api/v1/targets" \
  | jq -e '.data.activeTargets | map({job: .labels.job, scrapeUrl, health}) | sort_by(.job) | select(length == 3 and all(.health == "up"))'
```

直连请求应有非空回答。网关指标应出现带数值的真实样本，Agent 端点应列出 Counter 与 Histogram。Prometheus 每 `15s` 抓取一次，目标列表应显示 `agent:8080/metrics`、`gateway:4000/metrics` 和 `localhost:9090/metrics` 为 `up`。等直连请求计入 Prometheus 后再执行下一步。

### 3. 只发一次 Agent 请求，比较两个计数

| 指标或查询 | 含义 |
|---|---|
| `sum(last_over_time(litellm_proxy_total_requests_metric_total{job="gateway",requested_model="deepseek-flash"}[30s]))` | 对 `deepseek-flash` 的网关模型请求数。 |
| `sum(last_over_time(litellm_total_tokens_metric_total{job="gateway"}[30s]))` | 网关累计输入和输出 Token 数。 |
| `sum(last_over_time(agent_runs_total{job="agent"}[30s]))` | Agent 终态运行数，原始计数按 `status` 和 `tenant` 区分。 |
| `sum(last_over_time(agent_run_duration_ms_sum{job="agent"}[30s])) / sum(last_over_time(agent_run_duration_ms_count{job="agent"}[30s]))` | 由毫秒直方图计算 Agent 平均运行耗时。 |

```bash
GATEWAY_QUERY='sum(last_over_time(litellm_proxy_total_requests_metric_total{job="gateway",requested_model="deepseek-flash"}[30s]))'
AGENT_QUERY='sum(last_over_time(agent_runs_total{job="agent"}[30s]))'

prom_value() {
  curl -fsSG --max-time 5 "$PROM_URL/api/v1/query" --data-urlencode "query=$1" \
    | jq -er '.data.result[0].value[1] // "无样本"'
}

metric_grew() {
  jq -en --arg before "$1" --arg after "$2" '
    if $after == "无样本" then false
    else ($after | tonumber) > (if $before == "无样本" then 0 else $before | tonumber end)
    end' >/dev/null
}

run_case() {
  local gateway_before agent_before gateway_after agent_after deadline
  gateway_before=$(prom_value "$GATEWAY_QUERY") || return 1
  agent_before=$(prom_value "$AGENT_QUERY") || return 1
  printf '基线：网关=%s，Agent=%s\n' "$gateway_before" "$agent_before"

  curl -fsS --max-time 105 "$AGENT_URL/v1/runs" \
    -H 'Content-Type: application/json' \
    -d '{"input":"用一句话说明什么是幂等","tenant":"demo"}' \
    | jq -e 'select(.status == "completed" and (.run_id | type == "string") and (.output | type == "string" and test("\\S")))' \
    || return 1

  deadline=$(($(date +%s) + 60))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    gateway_after=$(prom_value "$GATEWAY_QUERY") || return 1
    agent_after=$(prom_value "$AGENT_QUERY") || return 1
    if metric_grew "$gateway_before" "$gateway_after" && metric_grew "$agent_before" "$agent_after"; then
      printf '网关：%s → %s；Agent：%s → %s\n' "$gateway_before" "$gateway_after" "$agent_before" "$agent_after"
      return 0
    fi
    sleep 3
  done
  printf '60 秒内指标未同时增长，最后读数：网关=%s，Agent=%s\n' "$gateway_after" "$agent_after" >&2
  return 1
}

prom_value "$GATEWAY_QUERY"  # 应查到上一步直连请求的正值
run_case
```

测试窗口内仅保留这一次 Agent 请求。保存 JSON 中的 `run_id`、`completed` 和非空 `output`，以及两条查询的前后值。基线为 `无样本` 时，首次正值即可通过。若改大 Agent 超时，按需同步调高命令的 `--max-time`。

### 4. 在 Grafana 核对真实数据

```bash
printf '%s/d/week6-pi-agent\n' "$GRAFANA_URL"
```

用 `admin` 登录并打开打印的 URL。看板 **PI Agent 运行监控** 由 provisioning 加载，数据源为 **Prometheus**。将右上角时间范围设为覆盖本轮请求的 **Last 15 minutes**，刷新后核对四个面板。至少两个面板应显示真实的非零值。保存截图时保留面板标题、数值和时间范围。

### 5. 停止、重建并复验

```bash
docker compose down
docker compose up -d --build
docker compose ps
```

等待四个服务恢复 `healthy`，重跑步骤 1 的探针和步骤 2 的 targets 命令，然后执行以下命令。

```bash
sleep 30
run_case
```

业务进程重启后计数重新开始。查询取最近 `30s` 内的最新抓取值，等待 `30s` 可以让重建前的样本退出这次基线。刷新原 Grafana URL，确认看板自动加载并显示新请求的数据。验收结束可用 `docker compose down` 停止整套服务，命名卷会保留。

## 工程优化和排查

- Agent 以 `node` 用户（UID 1000）运行。构建先复制 `package.json` 和 `package-lock.json` 执行 `npm ci`，再复制源码。只改源码即可复用依赖层。[Dockerfile](Dockerfile)
- 构建上下文只放行依赖清单、Dockerfile 和两份源码。`.env`、本地密钥文件及宿主机 `node_modules` 都在构建上下文和版本管理之外。[.dockerignore](.dockerignore) · [.gitignore](.gitignore)
- 端口访问失败时，先查 `docker compose ps` 和 `docker compose port`。网关返回 `401` 时，核对 `.env` 中的网关密钥及其映射。网关 target 为 `down` 时，在 `/api/v1/targets` 查看 `lastError`，确认 token 文件权限及网关 `/metrics` 是否为 `200`。
- 面板空白时，先检查 Prometheus 中的 `up` 和表里的 PromQL，再核对 Grafana 数据源与时间范围。模型回答为空时，查看网关直连响应的 `finish_reason`，确认模型可用和输出预算充足。

实现参考 [PI SDK 0.87.1](https://github.com/earendil-works/pi/blob/v0.87.1/packages/coding-agent/docs/sdk.md)、[LiteLLM Prometheus 指标](https://docs.litellm.ai/docs/proxy/prometheus)、[Docker Compose secrets](https://docs.docker.com/reference/compose-file/secrets/) 和 [Grafana provisioning](https://grafana.com/docs/grafana/latest/administration/provisioning/)。

## 本次实测

2026 年 11 月 27 日，首轮和重建后四个探针均返回 HTTP 200，三个抓取目标均为 UP。两次 Agent 请求均为 `completed`，返回非空回答。首轮网关计数从 1 增至 2，Agent 首次查到的计数为 1。重建后两侧首次查到的计数均为 1，Grafana 四个面板均显示非零值。[验收记录](check.md) · [Grafana 截图](evidence/grafana.png)
