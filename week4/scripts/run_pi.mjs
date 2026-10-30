#!/usr/bin/env node
/** Run a fresh real pi conversation with the pinned upstream pi-okf package. */
import { spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { preparePiTools } from "./prepare_pi_tools.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const phaseTools = {
  init: ["read", "grep", "write", "edit", "okf_spec", "okf_inspect", "okf_init", "okf_validate", "okf_capture", "session_evidence"],
  read: ["read", "grep", "okf_spec", "okf_inspect", "okf_validate", "session_evidence"],
  update: ["read", "grep", "write", "edit", "okf_spec", "okf_inspect", "okf_init", "okf_validate", "okf_capture", "session_evidence"],
  delete: ["read", "grep", "write", "edit", "okf_spec", "okf_inspect", "okf_validate", "okf_capture", "session_evidence", "remove_knowledge_file"],
};

function parseArguments(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    if (!["--project", "--output", "--phase", "--prompt"].includes(name) || !argv[index + 1]) {
      throw new Error("Usage: node scripts/run_pi.mjs --project PATH --output PATH --phase init|read|update|delete --prompt TEXT");
    }
    if (result[name.slice(2)]) throw new Error(`Duplicate option: ${name}`);
    result[name.slice(2)] = argv[index + 1];
  }
  for (const name of ["project", "output", "phase", "prompt"]) {
    if (!result[name]) throw new Error(`Missing --${name}`);
  }
  if (!Object.hasOwn(phaseTools, result.phase)) throw new Error("Invalid --phase");
  return result;
}

function redact(text) {
  let clean = text;
  for (const [name, value] of Object.entries(process.env)) {
    if (/(API_KEY|SECRET|TOKEN)$/.test(name) && value && value.length >= 8) clean = clean.split(value).join("[REDACTED]");
  }
  return clean;
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

function fingerprint(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const project = realpathSync(options.project);
  const output = resolve(options.output);
  if (existsSync(output) || existsSync(`${output}.summary.json`)) throw new Error("Output already exists; choose a fresh path to preserve evidence.");
  const key = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL_NAME;
  const baseUrl = process.env.OPENAI_BASE_URL;
  if (!key || !model || !baseUrl) throw new Error("Set OPENAI_API_KEY, OPENAI_BASE_URL and OPENAI_MODEL_NAME for real pi acceptance.");
  const endpoint = new URL(baseUrl);
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error("OPENAI_BASE_URL must not contain credentials, query or fragment.");
  if (endpoint.protocol !== "https:" && !["localhost", "127.0.0.1", "::1"].includes(endpoint.hostname)) throw new Error("Use HTTPS for a remote model endpoint.");
  if (existsSync(join(project, ".pi", "settings.json"))) throw new Error("The isolated runner requires a project without .pi/settings.json.");
  const packageRoot = join(root, "node_modules", "pi-okf");
  const upstream = join(packageRoot, "extensions", "okf.ts");
  const guard = join(root, "pi_extensions", "okf-guard.ts");
  const skill = join(packageRoot, "skills", "okf", "SKILL.md");
  const prompts = ["okf-init", "okf-update", "okf-upgrade", "okf-compact"].map(name => join(packageRoot, "prompts", `${name}.md`));
  const cli = join(root, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "cli.js");
  for (const path of [upstream, guard, skill, cli, ...prompts, join(root, ".venv/bin/python"), join(root, "scripts/session_evidence.py")]) {
    if (!existsSync(path)) throw new Error(`Required file does not exist: ${path}`);
  }
  const okfVersion = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")).version;
  const piVersion = JSON.parse(readFileSync(join(root, "node_modules/@earendil-works/pi-coding-agent/package.json"), "utf8")).version;
  if (okfVersion !== "0.4.0" || piVersion !== "0.80.10") throw new Error("Runtime versions differ from the pinned pi-okf acceptance configuration.");
  // A normal terminal does not inherit Codex's bundled rg. Validate and retain
  // a project-local executable before spending any tokens on a model session.
  const toolRuntime = await preparePiTools();
  const runId = randomUUID();
  const runtime = join(root, ".runtime", "pi-okf", runId);
  mkdirSync(runtime, { recursive: true, mode: 0o700 });
  mkdirSync(dirname(output), { recursive: true });
  writeJson(join(runtime, "settings.json"), {
    packages: [], extensions: [], skills: [], prompts: [], themes: [], enableInstallTelemetry: false,
    compaction: { enabled: false }, retry: { enabled: false, provider: { maxRetries: 0, timeoutMs: 120000 } },
  });
  writeJson(join(runtime, "models.json"), { providers: { homework: {
    // Pi 0.80 resolves explicit $ENV templates; a bare name is a literal key.
    baseUrl: baseUrl.replace(/\/$/, ""), api: "openai-completions", apiKey: "${OPENAI_API_KEY}",
    models: [{ id: model, name: model, input: ["text"], reasoning: endpoint.hostname.endsWith("deepseek.com"),
      contextWindow: 128000, maxTokens: 12000, compat: {
        supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false,
        supportsStrictMode: false, maxTokensField: "max_tokens",
        ...(endpoint.hostname.endsWith("deepseek.com") ? { thinkingFormat: "deepseek" } : {}),
      } }],
  } } });
  const allowedTools = phaseTools[options.phase];
  const args = [
    cli, "--print", "--mode", "json", "--provider", "homework", "--model", model, "--thinking", "off",
    "--no-extensions", "--extension", upstream, "--extension", guard,
    "--no-skills", "--skill", skill, "--no-prompt-templates",
    ...prompts.flatMap(path => ["--prompt-template", path]),
    "--no-themes", "--no-context-files", "--no-approve", "--tools", allowedTools.join(","),
    "--session-dir", join(runtime, "sessions"), "--append-system-prompt",
    "用户已明确指定第一题使用 pi-okf；只允许这里显式加载的 pi-okf 技能与扩展，其他第三方 skill/hook 不启用。"
      + `当前工作目录 ${project} 就是 login_demo 项目根目录；docs/、tests/、app/ 直接位于这里，不要追加 login_demo。`
      + "请使用原版 pi-okf 工作流与工具，把长期知识写入 okf/testing/session-tests.md，按真实来源和执行证据作答。"
      + "不要读取密码、密钥或环境配置；不得声称未执行的动作已完成。用中文给出实际保存路径和核验结果。",
    // Pass the original slash command through. Upstream input hooks transform
    // /okf-init and /okf-update before Pi expands the actual bundled skill.
    options.prompt,
  ];
  const started = new Date();
  const child = spawn(process.execPath, args, { cwd: project, env: {
    ...process.env, PI_CODING_AGENT_DIR: runtime, PI_SKIP_VERSION_CHECK: "1", PI_OFFLINE: "1",
    PATH: [toolRuntime.bin_dir, process.env.PATH].filter(Boolean).join(delimiter),
    OKF_GUARD_PROJECT: project, OKF_GUARD_PHASE: options.phase,
  }, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "", timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, 300000);
  child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });
  const result = await new Promise((accept, reject) => {
    child.on("error", reject); child.on("close", (code, signal) => accept({ code, signal }));
  }).finally(() => clearTimeout(timer));
  stdout = redact(stdout); stderr = redact(stderr);
  writeFileSync(output, stdout, { mode: 0o600 });
  writeFileSync(`${output}.stderr.txt`, stderr, { mode: 0o600 });
  const events = [], nonJsonLines = [];
  for (const line of stdout.split("\n").filter(Boolean)) {
    try { events.push(JSON.parse(line)); } catch { nonJsonLines.push(line); }
  }
  const session = events.find(event => event.type === "session");
  const messages = events.filter(event => event.type === "message_end" && event.message?.role === "assistant").map(event => event.message);
  const final = messages.at(-1);
  const toolCalls = events.filter(event => event.type === "tool_execution_start").map(event => ({ name: event.toolName, args: event.args, tool_call_id: event.toolCallId }));
  const toolErrors = events.filter(event => event.type === "tool_execution_end" && event.isError);
  const answer = final?.content?.filter(block => block.type === "text").map(block => block.text).join("\n") ?? "";
  const skillExpanded = events.some(event => event.message?.role === "user"
    && (typeof event.message.content === "string" ? event.message.content : event.message.content?.filter(block => block.type === "text").map(block => block.text).join("\n"))?.includes('<skill name="okf"'));
  const expansionRequired = /^\/(okf-init|okf-update|okf-upgrade|okf-compact)(?:\s|$)/.test(options.prompt);
  const ok = result.code === 0 && !timedOut && Boolean(session?.id) && Boolean(answer)
    && events.some(event => event.type === "agent_end") && !["error", "aborted"].includes(final?.stopReason)
    && nonJsonLines.length === 0 && (!expansionRequired || skillExpanded);
  const loadedResources = { extensions: [upstream, guard], skill, prompts };
  const summary = {
    ok, backend: "pi-okf", pi_okf_version: okfVersion, pi_version: piVersion, phase: options.phase,
    runner_id: runId, session_id: session?.id ?? null, new_session: true, model,
    endpoint_host: endpoint.hostname, real_model: true, started_at: started.toISOString(),
    completed_at: new Date().toISOString(), elapsed_seconds: (Date.now() - started.getTime()) / 1000,
    project, bundle_path: join(project, "okf"), memory_store: join(project, "okf"), event_log: output,
    runtime_dir: runtime, tool_runtime: toolRuntime, loaded_resources: loadedResources,
    resource_sha256: Object.fromEntries([upstream, guard, skill, ...prompts].map(path => [path, fingerprint(path)])),
    original_prompt: options.prompt, upstream_skill_expanded: skillExpanded,
    allowed_tools: allowedTools, tool_calls: toolCalls, tool_error_count: toolErrors.length,
    success_scope: "Real Pi process and response completed; upstream skill expansion is required for authoring slash commands. Task postconditions are checked separately.",
    answer, stop_reason: final?.stopReason ?? null, model_error: final?.errorMessage ?? null,
    token_usage: messages.map(message => message.usage ? {
      input: message.usage.input, output: message.usage.output, cache_read: message.usage.cacheRead,
      cache_write: message.usage.cacheWrite, total_tokens: message.usage.totalTokens,
    } : null), monetary_cost: null, exit_code: result.code, signal: result.signal, timed_out: timedOut,
    non_json_lines: nonJsonLines,
  };
  writeJson(`${output}.summary.json`, summary);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (!ok) process.exitCode = 1;
}

main().catch(error => { process.stderr.write(`${redact(error.message)}\n`); process.exitCode = 1; });
