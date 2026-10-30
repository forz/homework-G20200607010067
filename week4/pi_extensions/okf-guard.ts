/** Phase and file boundaries around the unmodified upstream pi-okf extension. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const executeFile = promisify(execFile);
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skill = realpathSync(path.join(repository, "node_modules/pi-okf/skills/okf/SKILL.md"));
const phases = new Set(["init", "read", "update", "delete"]);
type Phase = "init" | "read" | "update" | "delete";
const knowledgeFiles = ["okf/index.md", "okf/log.md", "okf/testing/session-tests.md", "okf/testing/delete-demo.md"];

function digest(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function prohibitedName(name: string): boolean {
  return name.startsWith(".env") || name === ".git" || name === ".pi"
    || /^(auth|credentials|secrets|models)\.json$/i.test(name);
}

/** Exported for no-model boundary checks. Paths are checked again before execution. */
export function createPolicy(projectPath: string, requestedPhase: string) {
  if (!phases.has(requestedPhase)) throw new Error("Invalid OKF_GUARD_PHASE");
  const phase = requestedPhase as Phase;
  const project = realpathSync(projectPath);
  const bundle = path.join(project, "okf");
  const readRoots = ["docs", "app", "tests", "okf"].map(part => path.join(project, part));
  const allowedWrites = new Set(knowledgeFiles.map(file => path.join(project, file)));

  function resolveProjectPath(value: unknown, fallback?: string): string {
    const raw = value === undefined ? fallback : value;
    if (typeof raw !== "string" || !raw.trim() || raw.startsWith("~") || raw.includes("\0")) {
      throw new Error("Use an explicit project-relative or absolute file path");
    }
    const target = path.resolve(project, raw);
    if (!isInside(project, target)) throw new Error("Path is outside the current project");
    let current = project;
    for (const part of path.relative(project, target).split(path.sep).filter(Boolean)) {
      if (prohibitedName(part)) throw new Error("Credential and configuration files are outside this task");
      current = path.join(current, part);
      try {
        if (lstatSync(current).isSymbolicLink()) throw new Error("Symlink paths are not allowed");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return target;
  }

  function readable(value: unknown): string {
    if (typeof value === "string" && path.resolve(project, value) === skill) return skill;
    const target = resolveProjectPath(value);
    if (!readRoots.some(root => isInside(root, target))) {
      throw new Error("Read only docs/, app/, tests/, okf/ or the explicitly loaded pi-okf skill");
    }
    return target;
  }

  function inspectTree(target: string): void {
    if (!existsSync(target)) return;
    const stat = lstatSync(target);
    if (stat.isSymbolicLink()) throw new Error("Searches cannot traverse symlinks");
    if (!stat.isDirectory()) return;
    for (const entry of readdirSync(target, { withFileTypes: true })) {
      if (prohibitedName(entry.name)) throw new Error("Search scope contains a protected configuration file");
      if (entry.isSymbolicLink()) throw new Error("Search scope contains a symlink");
      if (entry.isDirectory()) inspectTree(path.join(target, entry.name));
    }
  }

  function writable(value: unknown): string {
    if (phase === "read") throw new Error("The read phase cannot mutate knowledge or rerun tests");
    const target = resolveProjectPath(value);
    if (!allowedWrites.has(target)) throw new Error("Only the four designated OKF files may be changed");
    if (phase === "delete" && ![path.join(bundle, "index.md"), path.join(bundle, "log.md")].includes(target)) {
      throw new Error("The delete phase may edit only okf/index.md and okf/log.md");
    }
    return target;
  }

  function check(toolName: string, input: Record<string, unknown>): void {
    if (toolName === "read") {
      readable(input.path);
      return;
    }
    if (toolName === "find" || toolName === "grep") {
      const target = readable(input.path);
      if (target === skill) throw new Error("Read the skill directly; do not search its package tree");
      inspectTree(target);
      if (toolName === "find" && (typeof input.pattern !== "string" || input.pattern.includes("..") || path.isAbsolute(input.pattern))) {
        throw new Error("Find patterns must stay within their explicit search directory");
      }
      return;
    }
    if (toolName === "write" || toolName === "edit") {
      const target = writable(input.path);
      const authoredText = toolName === "write" ? input.content : input.newText;
      if (target === path.join(bundle, "testing/session-tests.md")
          && typeof authoredText === "string" && authoredText.includes("delete-demo")) {
        throw new Error("The durable session-tests concept must not reference delete-demo; keep this disposable fixture only in index.md/log.md so deletion preserves the durable concept");
      }
      return;
    }
    if (toolName === "okf_spec") return;
    if (toolName === "okf_inspect") {
      resolveProjectPath(input.path, ".");
      return;
    }
    if (["okf_init", "okf_capture", "okf_validate"].includes(toolName)) {
      if (resolveProjectPath(input.path, "okf") !== bundle) throw new Error("OKF tools must use the current project's okf/ bundle");
      if (toolName !== "okf_validate" && phase === "read") throw new Error("The read phase cannot mutate the bundle");
      if (toolName === "okf_init" && phase === "delete") throw new Error("The delete phase cannot initialize a bundle");
      inspectTree(bundle);
      return;
    }
    if (toolName === "session_evidence") {
      if (input.action === "verify") return;
      if (input.action === "capture" && ["init", "update"].includes(phase)) return;
      throw new Error("Test execution is available only in init/update phases");
    }
    if (toolName === "remove_knowledge_file" && phase === "delete") {
      if (resolveProjectPath(input.path) !== path.join(project, "okf/testing/delete-demo.md")) {
        throw new Error("Only the disposable delete-demo concept may be removed");
      }
      return;
    }
    throw new Error(`Tool is not allowed in this coursework phase: ${toolName}`);
  }
  return { phase, project, bundle, readable, writable, check };
}

export default function okfGuard(pi: ExtensionAPI) {
  const projectValue = process.env.OKF_GUARD_PROJECT;
  const phaseValue = process.env.OKF_GUARD_PHASE;
  if (!projectValue || !phaseValue) throw new Error("OKF_GUARD_PROJECT and OKF_GUARD_PHASE are required");
  const policy = createPolicy(projectValue, phaseValue);
  const observedReads = new Map<string, string>();
  const disposable = path.join(policy.project, "okf/testing/delete-demo.md");

  pi.on("tool_call", event => {
    try {
      policy.check(event.toolName, event.input as Record<string, unknown>);
    } catch (error) {
      return { block: true, reason: error instanceof Error ? error.message : "OKF task boundary rejected the call" };
    }
  });

  pi.on("tool_result", event => {
    if (event.toolName !== "read" || event.isError) return;
    try {
      const file = policy.readable(event.input.path);
      if (file !== disposable || !existsSync(file)) return;
      const sha256 = digest(file);
      observedReads.set(file, sha256);
      return { content: [...event.content, { type: "text", text: `Observed SHA-256 for this disposable concept: ${sha256}` }] };
    } catch {
      // No authorization is recorded if the observed file cannot be verified.
    }
  });

  pi.on("before_agent_start", event => ({
    systemPrompt: event.systemPrompt + "\n\n本次使用原版 pi-okf@0.4.0 维护项目长期记忆，知识主体只能写入当前项目 okf/ 的 Markdown。"
      + `当前项目根目录=${policy.project}；bundle=${policy.bundle}；phase=${policy.phase}。`
      + "知识文件限定为 okf/index.md、okf/log.md、okf/testing/session-tests.md、okf/testing/delete-demo.md；不要创建 testing/index.md。"
      + "delete-demo 是独立的删除验收占位，只有 index.md/log.md 可引用它；session-tests.md 不得提及或链接这个临时概念，以便删除时完整保留长期记忆且无悬空链接。"
      + "概念编写必须遵循显式加载的 okf 技能，先 okf_spec 和 okf_inspect，结束前 okf_validate。"
      + "只读取 docs/、app/、tests/、okf/ 和指定技能；find/grep 必须显式给出这些子目录，不能搜索项目根目录或src/。"
      + "session_evidence capture 会实际运行测试，只提供证据，不保存长期记忆。请将其 metadata 对象原样复制为 session-tests.md 的顶层 YAML frontmatter 字段，"
      + "其中 revision、receipt_path、source_snapshots、execution 不可改写或捏造；标准 type/title/description/tags/generated/sources 按 OKF 规范另写。"
      + "标准 sources 每项使用 resource: file:///真实绝对来源路径；sources 与自定义 source_snapshots 区分。receipt_path 是相对于项目根目录的证据回执，完整内容已由工具返回，无需另行读取证据目录。"
      + "bundle 内 Markdown 相对链接只链接本 bundle 的概念。外部项目来源用 sources.resource 的绝对 file URI，正文路径写成代码文本，不能用 ../../docs 等越界相对链接。结束前处理 okf_validate 的全部 errors 和 warnings，再验证到两者均为空。"
      + "更新后调用 session_evidence verify 核对概念元数据和当前来源。格式校验通过不等于事实验证通过。"
      + (policy.phase === "read" ? "当前阶段只读：从okf/index.md定位并读取概念、核对当前文件，调用session_evidence verify；禁止写入、重跑测试或更新日志。" : "")
      + (policy.phase === "delete" ? "删除阶段仅删除临时delete-demo概念：必须先read该文件，使用回执中的SHA-256调用remove_knowledge_file，随后更新index/log并okf_validate；保留session-tests概念。" : ""),
  }));

  pi.registerTool({
    name: "session_evidence",
    label: "Verify current session-test evidence",
    description: "capture reads current docs/testing.md, runs its allowlisted pytest command and returns trusted metadata; it never authors knowledge. "
      + "Copy metadata unchanged into the pi-okf concept's top-level frontmatter. verify reads the concept and checks its receipt and source hashes.",
    promptSnippet: "Capture actual session-test evidence or verify the current OKF concept's provenance",
    parameters: Type.Object({
      action: ["init", "update"].includes(policy.phase)
        ? Type.Union([Type.Literal("capture"), Type.Literal("verify")]) : Type.Literal("verify"),
    }),
    executionMode: "sequential",
    async execute(_toolCallId, params, signal) {
      policy.check("session_evidence", params);
      const python = path.join(repository, ".venv/bin/python");
      const helper = path.join(repository, "scripts/session_evidence.py");
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        ["PATH", "HOME", "TMPDIR", "SYSTEMROOT", "LANG", "LC_ALL"].includes(key)));
      env.PYTHONDONTWRITEBYTECODE = "1";
      env.PYTEST_DISABLE_PLUGIN_AUTOLOAD = "1";
      let stdout: string;
      try {
        const result = await executeFile(python, [helper, "--project", policy.project, "--action", params.action],
          { cwd: policy.project, env, signal, timeout: 70000, maxBuffer: 2 * 1024 * 1024 });
        stdout = result.stdout;
      } catch (error) {
        const failure = error as { stdout?: string; code?: string | number };
        if (!failure.stdout) throw new Error(`Evidence helper failed (${failure.code ?? "unknown"})`);
        stdout = failure.stdout;
      }
      const result = JSON.parse(stdout);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], details: result, isError: !result.ok };
    },
  });

  if (policy.phase === "delete") {
    pi.registerTool({
      name: "remove_knowledge_file",
      label: "Remove the disposable OKF concept",
      description: "Remove only okf/testing/delete-demo.md after reading it in this session. SHA-256 must match the read receipt and current file. Update index/log afterwards using pi-okf.",
      parameters: Type.Object({ path: Type.Literal("okf/testing/delete-demo.md"), sha256: Type.String({ pattern: "^[a-f0-9]{64}$" }) }),
      executionMode: "sequential",
      async execute(_toolCallId, params) {
        policy.check("remove_knowledge_file", params);
        const file = policy.readable(params.path);
        if (!observedReads.has(file) || observedReads.get(file) !== params.sha256 || digest(file) !== params.sha256) {
          throw new Error("Read the current disposable concept first; SHA-256 must match that read and the file");
        }
        unlinkSync(file);
        observedReads.delete(file);
        const result = { ok: true, removed_path: file, sha256: params.sha256, backend: "pi-okf", scope: "One explicit disposable Markdown concept; indexes/logs are updated by the upstream workflow" };
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], details: result };
      },
    });
  }
}
