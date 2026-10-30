# 作业四：项目长期记忆与混合检索 RAG

基于 [login_demo](login_demo/README.md) 完成两道作业：使用 **pi-okf** 为 pi 提供可跨会话复用的项目长期记忆；用 Python、LlamaIndex、真实中文 Embedding、BM25 和 RRF 实现可追溯、可更新的 RAG。

课程资料：[4-3 Memory](4-3.pdf)、[4-4 RAG](4-4.pdf)、[作业要求](AI%20Agent%20全栈工程师训练营-作业四.pdf)。作业第二题同时出现 Top-3 和 Top-5，本实现展示每路 **Top-5**，覆盖更完整的要求。

## 交付入口

- [验收报告与六个截图页面](output/acceptance/20261029T113529Z/report.html)
- [机器可读验收结果](output/acceptance/20261029T113529Z/summary.json)
- [六张截图](output/acceptance/20261029T113529Z/screenshots/manifest.json)
- [原始 pi 会话与模型回执](output/acceptance/20261029T113529Z/)

截图由 Chromium 实际打开验收报告后逐卡片截取；报告内容来自保留的真实执行回执，**不是伪造终端输出**。可从页面内的链接查看原始 JSON、模型回答、检索全文、来源哈希及执行时间。

## 课程内容如何落实

| 课程要点 | 本次实现 |
| --- | --- |
| 短期状态与长期知识分开 | pi JSONL 保存本次执行；pi-okf 将可复用的测试入口写入 Markdown 概念文件，`index.md` 管目录，`log.md` 管历史 |
| 事实、要求、推断应区分 | 概念保留 OKF `type`、来源与正文适用范围；测试通过的结论必须有实际执行回执 |
| 下次使用前核对来源 | 新会话先从 index 定位并实际读取概念，再用 `session_evidence verify` 检查文件存在性和 SHA-256；变化后返回 `stale` |
| 更新先核对项目和记录 | 每个项目独立 `okf/`；核对规范化项目身份，更新同一个 `testing/session-tests.md`，删除限定到准确临时概念 |
| RAG 增强当前输入，不修改模型参数 | 资料加载→分块→两路检索→融合→证据装配→真实模型回答 |
| 来源与适用范围不能丢失 | 分块保存相对路径、小节、行号、原文件哈希和资料性质 |
| 向量与关键词互补 | 真实 BGE 中文向量 + jieba 中文分词 BM25；保留完整英文代码标识符 |
| RRF 融合名次，不直接相加分数 | 每路候选 10 条，按节点 ID 累加 `1 / (60 + rank)`，输出前 5 条 |
| 旧资料不能继续充当当前证据 | 两路索引按同一 generation 一起发布；查询前核对资料哈希，变化后要求重建 |
| 有引用不等于所有结论正确 | 检查引用编号和逐句分钟数；保留原始回答与证据供人工复核，不宣称完整语义验证 |

第一题使用用户明确指定的 `pi-okf@0.4.0`。运行器只显式加载该包的扩展、`okf` 技能和命令模板，以及本仓库的范围检查辅助扩展；其他第三方资源发现保持关闭，不修改全局 Codex skill/hook 配置。

## login_demo 的补齐范围

原项目是 TypeScript/Express 登录示例，没有课程要求的 Python 会话测试和有效期资料。因此新增：

- `login_demo/app/config.py`：初始有效期 `30 * 60` 秒。
- `login_demo/app/session.py`：创建、固定到期判断、退出撤销。
- `login_demo/tests/test_session.py`：15 项边界测试。
- `login_demo/docs/`：规则、测试说明、架构、FAQ、退出与适用范围。

Python 会话是教学模型，**没有接入原 TypeScript HTTP 服务**。原 `src/utils/token.ts` 没有 TTL；不能把 Python 的 30 分钟规则解释为原 HTTP 接口已具备过期能力。退出操作返回撤销后的不可变对象，调用者须保留返回值；这里没有数据库或业务会话持久化。

原 `login_demo` 保留初始测试路径和 30 分钟规则。测试迁移及 20 分钟更新都在验收目录中的两个独立副本完成，方便重复演示。

## 环境与运行

需要 Python 3.12、Node.js 22.19 或更新版本。pi 原生 `grep` 还需要 `rg`（ripgrep），运行器会在调用模型前准备项目内副本，不依赖 Codex 临时加入的 PATH。在新机器上：

```bash
cd /path/to/week4
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.lock.txt
npm ci --ignore-scripts
node scripts/prepare_pi_tools.mjs
node node_modules/playwright/cli.js install chromium
```

Python 直接依赖见 [requirements.txt](requirements.txt)，完整解析版本见 [requirements.lock.txt](requirements.lock.txt)。Node 依赖由 `package-lock.json` 固定：`pi-okf@0.4.0`、`@earendil-works/pi-coding-agent@0.80.10`、`typebox@1.1.38`。使用与 pi-okf 包接口匹配的 pi 运行时，不需要全局安装 pi。

`prepare_pi_tools.mjs` 优先复用 `.runtime/pi-tools/bin/rg`；缺失时复制并验证 PATH 中的 `rg`，两者都没有则通过 pi 自带下载器从 ripgrep 官方发布准备工具。首次下载需要网络，版本和 SHA-256 会写入验收回执。设置 `PI_OFFLINE=1` 时禁止下载，须预先准备缓存或在 PATH 安装 ripgrep。每个隔离会话显式使用该项目副本；准备失败会在调用模型前给出错误，不再到 `memory_search_succeeded` 才发现缺少工具。

真实模型从环境读取以下配置，参考 [.env.example](.env.example)。程序不会自动读取 `.env`，不会将密钥写入报告或记忆。

```bash
export OPENAI_BASE_URL='https://api.deepseek.com'
export OPENAI_MODEL_NAME='你的可用模型名称'
read -s OPENAI_API_KEY
export OPENAI_API_KEY
```

已有这些环境变量时直接使用现有值。此处的 `OPENAI_*` 表示兼容接口配置，不要求模型供应商是 OpenAI。真实验收使用当前配置的 DeepSeek 模型；调用失败会报告失败，不替换为模拟回答。

Embedding 在本地执行 `BAAI/bge-small-zh-v1.5` 的真实 ONNX 推理，512 维；首次运行从 Hugging Face 下载约 90 MB 模型，缓存位于 `~/.cache/week4-fastembed`。索引记录实际模型文件指纹、模型名、维数和实现版本，加载时必须匹配。

一条命令重新完成两道题与六张截图：

```bash
.venv/bin/python scripts/run_acceptance.py
```

默认创建 `output/acceptance/<UTC时间>/`；也可以传 `--output 新目录`。为保护执行证据，已有输出目录会被拒绝。需要真实模型访问和首次 Embedding 下载的网络。完整流程在副本中运行，结束前检查原始样例内容未变。

只重做第一题、复用已保留且未改动的第二题真实回执：

```bash
.venv/bin/python scripts/run_acceptance.py \
  --reuse-rag output/acceptance/submission \
  --output output/acceptance/my-okf-run
```

此前保留的 `submission-okf` 采用这一方式；交付入口所指的最新验收已重新完整执行两道题。复用前核对 RAG 实现源码、来源文件和两代索引的文件指纹。`summary.json` 记录 `rag_reused_from`；原 `submission` 目录中的 RAG 资料、索引和原始回答继续保留，报告明确区分新执行的 pi-okf 证据与复用的 RAG 证据。

## 第一题：使用 pi-okf 的项目长期记忆

实现入口：[pi-okf 原包](https://github.com/kaishin/pi-okf/tree/v0.4.0)、[独立会话启动器](scripts/run_pi.mjs)、[执行范围检查](pi_extensions/okf-guard.ts)、[测试与来源核验](scripts/session_evidence.py)。

长期记忆的实际载体是 **`<project>/okf/testing/session-tests.md`**，包含 YAML frontmatter 和 Markdown 正文。`pi-okf` 的 `/okf-init`、`/okf-update` 通过随包 `okf` 技能引导真实模型编写概念、维护目录和记录历史；模型使用 pi 的 `read/write/edit` 文件工具完成实际读写。

这里的 `<project>` 是传给 `run_pi.mjs --project` 的工作目录。执行 `scripts/run_acceptance.py` 时，脚本会先把 `login_demo/` 复制到本次输出目录的 `memory-project/`，再在副本中生成记忆。因此 **仓库原始 `login_demo/` 下没有 `okf/`**；验收产物的实际结构是：

```text
output/acceptance/<本次运行目录>/memory-project/
├── app/、tests/、docs/           # 当前项目事实来源
├── evidence/test-<uuid>.json     # 实际测试执行回执，不是长期记忆后端
└── okf/
    ├── index.md                 # 概念目录
    ├── log.md                   # 更新历史
    └── testing/
        └── session-tests.md     # 项目长期记忆，更新时保留原路径
```

当前保留的最新运行目录为 `20261029T113529Z`，可直接查看 [okf 索引](output/acceptance/20261029T113529Z/memory-project/okf/index.md)、[更新日志](output/acceptance/20261029T113529Z/memory-project/okf/log.md) 和 [长期记忆文件](output/acceptance/20261029T113529Z/memory-project/okf/testing/session-tests.md)。每次重新验收都会生成新目录；指定 `--output` 时，以该目录下的 `memory-project/okf/` 为准，也可以从 `memory-write.jsonl.summary.json` 的 `bundle_path` 查看绝对路径。

下文手动复查命令使用的是另一个临时副本 `$DEMO_PROJECT`，其记忆位置相应为 `$DEMO_PROJECT/okf/`。

pi-okf 提供 `okf_spec`、`okf_inspect`、`okf_init`、`okf_validate`、`okf_capture` 和 `okf_diff`。其中 `okf_init` 工具只创建目录/日志脚手架；**有用的概念内容由模型基于实际文件和执行回执写入**。包没有独立的 `okf_search`、`okf_read` 或 `okf_delete` 工具，本实现通过原生文件工具查找、读取、编辑概念，删除临时概念后同步目录和日志。

`session_evidence` 是证据辅助工具：`capture` 执行说明中允许的 pytest 命令并返回真实执行信息；`verify` 读取既有 Markdown，核对项目身份、来源哈希和执行回执。它不创建或更新 OKF 概念，也不保存另一套记忆。`okf_validate` 只验证格式；`verify` 通过也只说明记录与当前来源及执行证据一致，两者不能混称为业务逻辑已全面正确。

### 人工复查三次真实会话

以下命令在 `week4` 执行，使用独立临时项目，不覆盖提交证据：

```bash
export DEMO_RUN="$(mktemp -d /tmp/week4-okf.XXXXXX)"
cp -R login_demo "$DEMO_RUN/login_demo"
export DEMO_PROJECT="$DEMO_RUN/login_demo"

# 会话一：运行原包 /okf-init，模型实际写入 Markdown 概念。
node scripts/run_pi.mjs \
  --project "$DEMO_PROJECT" --output "$DEMO_RUN/write.jsonl" --phase init \
  --prompt '/okf-init 仅建立当前项目的会话测试记忆。读取 docs/testing.md 与测试代码，调用 session_evidence capture，按返回的真实 metadata 写入 okf/testing/session-tests.md；维护 index.md/log.md，最后调用 okf_validate。另建 testing/delete-demo.md 作为稍后删除验收的临时概念。不要保存凭证或修改业务文件。返回实际保存路径、来源与测试结果。'

# 会话二：独立进程和新session，只开放读取与核验动作。
node scripts/run_pi.mjs \
  --project "$DEMO_PROJECT" --output "$DEMO_RUN/read.jsonl" --phase read \
  --prompt '从当前项目 okf/index.md 查找会话测试概念，实际读取原文件，再读取当前测试说明与测试文件，调用 session_evidence verify 核对来源。只查找读取，不重跑测试或改写记忆；区分历史测试结果与本次文件核验。'

# 在副本迁移测试并同步说明。
.venv/bin/python - <<'PY'
import os
from pathlib import Path
from scripts.run_acceptance import migrate_tests
migrate_tests(Path(os.environ['DEMO_PROJECT']))
PY

# 旧概念应返回 stale，旧测试入口不再存在。
.venv/bin/python scripts/session_evidence.py \
  --project "$DEMO_PROJECT" --action verify

# 会话三：运行原包 /okf-update，更新同一概念文件。
node scripts/run_pi.mjs \
  --project "$DEMO_PROJECT" --output "$DEMO_RUN/update.jsonl" --phase update \
  --prompt '/okf-update 测试已迁移到 tests/auth/test_session.py，当前说明已同步。先读取旧概念和当前说明，调用 session_evidence capture 实际运行新入口，再按真实 metadata 更新同一 okf/testing/session-tests.md，保留原record_id、递增revision并维护index/log，最后okf_validate和session_evidence verify。返回新命令、同一路径和测试结果。'
```

预期：第一条概念的 `revision` 为 1；新会话实际读取 `okf/index.md`、概念和来源文件，来源哈希一致；迁移后旧记录为 `stale`；更新后的概念路径与 `record_id` 不变，`revision` 为 2，命令变为 `python -m pytest tests/auth/test_session.py -q`，实际执行返回 15 passed。

`capture` 仅执行当前说明中符合白名单的 pytest 入口，使用当前 Python 并禁用外部 pytest 插件自动加载；凭证不会传入测试子进程。概念中的 `source_snapshots`、`execution` 等自定义字段来自实际回执，不能由模型补写未经执行的结论。只读阶段从执行层禁止写入、更新和重跑测试。

### 删除与原生格式校验

删除流程仅针对刚才创建的临时概念，不删除会话测试知识。长期概念 `session-tests.md` 不得引用这个临时占位；其目录链接由 `index.md` 管理，避免删除后产生悬空引用：

```bash
node scripts/run_pi.mjs \
  --project "$DEMO_PROJECT" --output "$DEMO_RUN/delete.jsonl" --phase delete \
  --prompt '/okf-compact all conservative 只删除明确指定的临时概念 okf/testing/delete-demo.md。先读取确认内容，使用 remove_knowledge_file 按准确路径和当前SHA-256删除，清除index中的链接并在log记录；保留 testing/session-tests.md，最后调用okf_validate并确认临时概念不存在。'

# 原包CLI校验当前bundle；0=无错误或警告，2=仅警告，1=格式错误。
node node_modules/pi-okf/bin/pi-okf.js validate "$DEMO_PROJECT/okf" --json

# 直接查看实际长期记忆文件。
cat "$DEMO_PROJECT/okf/testing/session-tests.md"
```

`remove_knowledge_file` 是受限文件删除工具，只接受演示临时概念的准确路径和匹配的当前内容哈希；它不是另一套记忆存储。删除后目录链接也应消失，原包校验应通过；历史日志和独立执行回执可以保留。

每个项目独立使用自己的 `okf/`，概念同时记录规范化项目路径及其隔离 ID。复制或搬移项目后必须重新核对项目身份和来源，不能直接把旧项目的执行事实当作新项目结果。入口脚本关闭其他包、技能、模板和全局配置发现，允许范围由 `--phase` 明确限定。

## 第二题：LlamaIndex 混合 RAG

实现入口：[分块与来源](rag/ingest.py)、[真实 Embedding](rag/embedding.py)、[BM25 与 RRF](rag/retrieval.py)、[持久化](rag/store.py)、[真实模型与引用核验](rag/answer.py)。

```mermaid
flowchart LR
    A[项目 docs 与 Python 会话源码] --> B[LlamaIndex 分块及来源元数据]
    B --> C[真实中文 Embedding / VectorStoreIndex]
    B --> D[jieba / BM25]
    C --> E[同一 generation 持久化]
    D --> E
    E --> F[加载并校验两路索引]
    F --> G[RRF 合并排名]
    G --> H[带编号的原文证据]
    H --> I[真实模型回答]
    I --> J[引用编号与分钟数核验]
```

语料白名单为 `docs/*.md`、`app/config.py`、`app/session.py`，避免把原示例数据库中的演示密码和已有完整答案 `artifacts/login-flow.md` 送入索引。Markdown 先按标题解析，再按 384 token / 32 token overlap 拆分长段；代码采用保留原文的文本分块，并不宣称 AST 分块。

两路使用相同 `TextNode`。节点 ID 包含来源路径、文件哈希和分块位置；更新文件会替换该文件旧节点。向量使用 LlamaIndex 本地 JSON 存储；BM25 保存相同节点顺序与分词语料，加载时恢复统计量。小规模课程数据采用全量重建：先把两路完整写入新 generation，最后原子替换 `active.json`。失败的构建不会发布；旧 generation 仅供审计，不进入当前查询。

### 人工复查建库、三路查询与更新

```bash
export RAG_RUN="$(mktemp -d /tmp/week4-rag.XXXXXX)"
cp -R login_demo "$RAG_RUN/login_demo"
export RAG_PROJECT="$RAG_RUN/login_demo"

.venv/bin/python -m rag build \
  --project "$RAG_PROJECT" --index "$RAG_RUN/index" --output "$RAG_RUN/build.json"

.venv/bin/python -m rag query \
  --project "$RAG_PROJECT" --index "$RAG_RUN/index" --output "$RAG_RUN/query-30.json"

# 仅修改副本：规则、相关说明、配置和显式测试期望同步变化。
.venv/bin/python - <<'PY'
import os
from pathlib import Path
from scripts.run_acceptance import update_ttl
print(update_ttl(Path(os.environ['RAG_PROJECT'])))
PY

# 重建前查询应退出1：发现来源变化，拒绝用旧索引回答。
.venv/bin/python -m rag query \
  --project "$RAG_PROJECT" --index "$RAG_RUN/index" --retrieve-only

.venv/bin/python -m rag build \
  --project "$RAG_PROJECT" --index "$RAG_RUN/index" --output "$RAG_RUN/rebuild.json"
.venv/bin/python -m rag query \
  --project "$RAG_PROJECT" --index "$RAG_RUN/index" --output "$RAG_RUN/query-20.json"
```

预期：初始回答 30 分钟；更新后回答 20 分钟，引用新文件哈希；旧节点 ID 不在当前向量、BM25 或三路返回结果中。完整验收还会执行更新后的 15 项会话测试，并检查活跃语料没有遗留 `30 分钟` 或 `30 * 60`。

`query` 不重新建库；它从磁盘加载索引。`--retrieve-only` 不调用生成模型，但仍使用真实 Embedding。切换模型必须重新建库。搬移项目路径后也需要重建索引和记忆，因为旧记录与原项目路径绑定。

模型只收到 RRF 的五段原文和来源，提示明确将资料当数据而非指令。默认有效期问答如果引用编号不合法或分钟数缺乏对应证据，结果保留以便排查，但 `ok=false` 且 CLI 退出 1。复杂自然语言推理仍需人工核对。API usage 缺失时记录 `null`，没有提供价格时不推算费用。

## 验收与提交材料

第一题以 `output/acceptance/20261029T113529Z/summary.json` 和原始 pi 会话为准，检查真实加载 pi-okf、概念 Markdown 持久化、新会话读取、测试迁移、同概念更新及精确删除。测试总数和检查数量由本轮回执记录，不沿用旧实现的通过数量。

当前交付目录中的第二题也已完整执行真实建库与模型查询：**17 个节点 / 512 维**，更新后 **12 个旧节点**退出当前索引，模型回答由 **30 分钟**变为 **20 分钟**。原始模型回答、索引代次和执行证据均保留在同一运行目录；重新渲染报告不会重新调用模型。

本地回归测试与真实模型验收分开：`tests/test_rag.py` 使用明确命名的测试 Embedding 验证存储、失效、融合和错误分支；**提交中的 RAG 建库和查询不使用它**，而是实际 BGE 向量及真实模型回答。

```bash
# 工程回归，不调用生成模型。
.venv/bin/python -m pytest tests -q

# 原始样例的15项会话测试。
(cd login_demo && ../.venv/bin/python -m pytest tests/test_session.py -q)

# 从既有回执重新生成报告和六张截图，不调用模型。
.venv/bin/python scripts/render_report.py --run output/acceptance/20261029T113529Z
node scripts/capture_screenshots.mjs --run output/acceptance/20261029T113529Z
```

| 作业提交项 | 证据 |
| --- | --- |
| 长期记忆持久化 | [截图 1](output/acceptance/20261029T113529Z/screenshots/01-memory-write.png)、[写入原始会话](output/acceptance/20261029T113529Z/memory-write.jsonl) |
| 全新会话读取与核对 | [截图 2](output/acceptance/20261029T113529Z/screenshots/02-memory-read.png)、[读取原始会话](output/acceptance/20261029T113529Z/memory-read.jsonl) |
| 测试迁移与原记录更新 | [截图 3](output/acceptance/20261029T113529Z/screenshots/03-memory-update.png)、[更新回执](output/acceptance/20261029T113529Z/memory-after.json) |
| 精确删除临时概念，保留其他知识 | [删除原始会话](output/acceptance/20261029T113529Z/memory-delete.jsonl)、[删除后原生校验](output/acceptance/20261029T113529Z/memory-validate-delete.json) |
| 真实 Embedding 建库与来源 | [截图 4](output/acceptance/20261029T113529Z/screenshots/04-rag-build.png)、[建库回执](output/acceptance/20261029T113529Z/rag-build.json) |
| 三路 Top-5 与真实模型回答 | [截图 5](output/acceptance/20261029T113529Z/screenshots/05-rag-query.png)、[查询全文](output/acceptance/20261029T113529Z/rag-query.json) |
| 20 分钟更新、新引用、旧块退出 | [截图 6](output/acceptance/20261029T113529Z/screenshots/06-rag-update.png)、[更新查询全文](output/acceptance/20261029T113529Z/rag-update-query.json) |

`summary.json` 是本次实际验收状态的依据，包含每个检查项、会话 ID、pi-okf 后端与版本、RAG 证据来源、节点数和索引代次。`report.html` 可离线打开；生成报告时会读取落盘索引核对节点集合。第一题的格式校验与来源/测试核验分别展示；第二题复用回执会显示来源目录。

运行时依赖、缓存和试跑数据不作为提交材料：`.venv/`、`node_modules/`、`.runtime/`、`output/runs/` 已忽略。`output/acceptance/20261029T113529Z/` 保留当前报告、六张截图、pi-okf 原始回执、项目副本、Markdown 知识包及 RAG 两代索引。此前采用复用方式的 `submission-okf/` 依赖 `submission/` 中的 RAG 资料，若保留或搬移那份历史报告，须同时保留其来源目录。

## 技术参考

- [LlamaIndex 持久化与加载](https://developers.llamaindex.ai/python/framework/module_guides/storing/save_load/)
- [LlamaIndex BM25 检索说明](https://developers.llamaindex.ai/python/framework/integrations/retrievers/bm25_retriever/)
- [FastEmbed 官方模型与用法](https://qdrant.tech/documentation/embeddings/fastembed/)
- [pi-okf 0.4.0 源码与说明](https://github.com/kaishin/pi-okf/tree/v0.4.0)
- [pi 官方扩展接口](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md)

