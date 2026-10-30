#!/usr/bin/env node
/** Prepare a real ripgrep binary for isolated pi sessions without loading pi skills. */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const executeFile = promisify(execFile);
const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const binaryName = process.platform === "win32" ? "rg.exe" : "rg";
const installHint = "Install ripgrep (macOS: brew install ripgrep; Debian/Ubuntu: apt install ripgrep), "
  + "or put a working rg on PATH, then rerun. Online setup can also download it through pi's upstream tool manager.";

function exists(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }
}

async function validate(binary, label) {
  try {
    const stat = lstatSync(binary);
    if (!stat.isFile()) throw new Error("expected a regular binary file, not a directory or symbolic link");
    const { stdout } = await executeFile(binary, ["--version"], {
      encoding: "utf8", timeout: 5000, maxBuffer: 64 * 1024, windowsHide: true,
    });
    const version = stdout.trim().split(/\r?\n/, 1)[0];
    if (!/^ripgrep\s+\S+/.test(version)) throw new Error("--version did not identify ripgrep");
    return { version, sha256: createHash("sha256").update(readFileSync(binary)).digest("hex") };
  } catch (error) {
    throw new Error(`${label} is unusable at ${binary}: ${error.message}. ${installHint}`);
  }
}

function findOnPath() {
  const searchPath = process.env.PATH ?? process.env.Path ?? "";
  for (const directory of searchPath.split(delimiter)) {
    const candidate = resolve(directory || ".", binaryName);
    if (exists(candidate)) return realpathSync(candidate);
  }
  return null;
}

async function copyAtomically(source, destination) {
  const temporary = join(dirname(destination), `.${binaryName}.${process.pid}.${randomUUID()}.tmp`);
  try {
    copyFileSync(source, temporary);
    if (process.platform !== "win32") chmodSync(temporary, 0o755);
    await validate(temporary, "Copied ripgrep");
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function bootstrap(cacheRoot) {
  const manager = pathToFileURL(join(repository, "node_modules/@earendil-works/pi-coding-agent/dist/utils/tools-manager.js")).href;
  const script = "const { ensureTool } = await import(process.argv[1]);"
    + "const binary = await ensureTool('rg', true);"
    + "process.stdout.write(JSON.stringify({ binary: binary ?? null }) + '\\n');"
    + "if (!binary) process.exitCode = 1;";
  try {
    await executeFile(process.execPath, ["--input-type=module", "--eval", script, manager], {
      // Set the cache location only in this subprocess. PI_OFFLINE is inherited;
      // an unset value permits pi's explicit bootstrap download.
      env: { ...process.env, PI_CODING_AGENT_DIR: cacheRoot },
      cwd: repository, encoding: "utf8", timeout: 150000, maxBuffer: 256 * 1024, windowsHide: true,
    });
  } catch (error) {
    const offline = /^(1|true|yes)$/i.test(process.env.PI_OFFLINE ?? "");
    const reason = error.killed ? "setup timed out after 150 seconds" : "pi's tool manager could not prepare ripgrep";
    throw new Error(`ripgrep (rg) is unavailable: ${reason}. `
      + (offline ? "PI_OFFLINE is enabled, so downloads are disabled. " : "Check access to GitHub releases. ")
      + installHint);
  }
}

/** Return an executable project-local binary plus its observed version and hash. */
export async function preparePiTools({ cacheRoot = join(repository, ".runtime/pi-tools") } = {}) {
  const cache = resolve(cacheRoot);
  const binDir = join(cache, "bin");
  const binary = join(binDir, binaryName);
  let source = "cache";
  if (!exists(binary)) {
    const pathBinary = findOnPath();
    mkdirSync(binDir, { recursive: true, mode: 0o700 });
    if (pathBinary) {
      // A broken PATH binary is an error, not a reason to silently download a replacement.
      await validate(pathBinary, "ripgrep found on PATH");
      await copyAtomically(pathBinary, binary);
      source = "path-copy";
    } else {
      await bootstrap(cache);
      source = "pi-bootstrap";
    }
  }
  const observed = await validate(binary, "Cached ripgrep");
  return { rg_path: binary, bin_dir: binDir, ...observed, source };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const options = args.length === 0 ? {} : args.length === 2 && args[0] === "--cache-root"
    ? { cacheRoot: args[1] } : null;
  if (!options) {
    process.stderr.write("Usage: node scripts/prepare_pi_tools.mjs [--cache-root PATH]\n");
    process.exitCode = 1;
  } else {
    preparePiTools(options).then(result => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    }).catch(error => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    });
  }
}
