import { spawn } from 'node:child_process';
import { access, mkdir, open, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { PiTraceRecorder, MAX_FILE_BYTES, MAX_SPANS } from '../public/trace.js';

export const PI_RESOURCE_FLAGS = ['--no-extensions', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-mcp'];

// Split on LF only: U+2028/U+2029 inside valid JSON strings are content.
export function jsonLines(onRecord, maxLineBytes = MAX_FILE_BYTES) {
  let pending = '';
  return {
    push(chunk) {
      pending += chunk;
      let index;
      while ((index = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, index).replace(/\r$/, '');
        pending = pending.slice(index + 1);
        if (Buffer.byteLength(line) > maxLineBytes) throw new Error('Pi 事件行超过文件大小限制。');
        if (line.trim()) onRecord(JSON.parse(line));
      }
      if (Buffer.byteLength(pending) > maxLineBytes) throw new Error('Pi 事件行超过文件大小限制。');
    },
    finish() { if (pending.trim()) throw new Error('Pi 输出被截断：最后一条事件缺少换行符。'); },
  };
}

async function runPi({ executable, prefix, args, cwd, timeoutMs, signal, onEvent }) {
  return new Promise(resolveRun => {
    let child, settled = false, ended = false, fatal, timer, forceTimer;
    const stop = message => {
      fatal ||= message;
      child?.kill('SIGTERM');
      forceTimer ||= setTimeout(() => child?.kill('SIGKILL'), 2000);
    };
    const finish = result => {
      clearTimeout(timer); clearTimeout(forceTimer);
      signal?.removeEventListener('abort', abort);
      resolveRun(result);
    };
    const abort = () => stop('用户中断采集。');
    const lines = jsonLines(event => {
      onEvent(event);
      if (event.type === 'agent_end' && !event.willRetry) ended = true;
      if (event.type === 'agent_settled') { settled = true; if (event.aborted) fatal = 'Pi 已中断本轮对话。'; }
    });
    try { child = spawn(executable, [...prefix, ...args], { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (error) { finish({ error: `无法启动 Pi：${error.message}` }); return; }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', data => { if (!fatal) { try { lines.push(data); } catch (error) { stop(`Pi 事件解析失败：${error.message}`); } } });
    // Do not persist stderr: provider diagnostics can contain credentials.
    child.stderr.resume();
    child.on('error', error => { fatal ||= `无法启动 Pi：${error.code || error.message}。请确认已安装 Pi 并加入 PATH。`; });
    child.on('close', (code, exitSignal) => {
      if (!fatal) { try { lines.finish(); } catch (error) { fatal = error.message; } }
      if (!fatal && (code !== 0 || (!settled && !ended))) fatal = `Pi 未完整结束（退出码 ${code ?? exitSignal}）。请检查 Pi 模型与凭证配置。`;
      finish({ error: fatal });
    });
    timer = setTimeout(() => stop(`本轮超过 ${timeoutMs / 1000} 秒，已终止 Pi。`), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}

export async function captureConversation({
  prompts, title = 'Pi 对话采集', name, cwd = process.cwd(), outputDir = resolve(cwd, 'output'),
  executable = process.env.PI_BIN || 'pi', prefix = [], provider, model, tools = 'read',
  timeoutMs = 120000, signal, onProgress = () => {},
}) {
  if (!Array.isArray(prompts) || !prompts.length || prompts.length > 50 || !prompts.every(p => typeof p === 'string' && p.trim())) throw new Error('prompts 必须包含 1～50 条非空文本。');
  if (!/^[a-zA-Z0-9][\w.-]{0,79}$/.test(name || '')) throw new Error('输出名称须为 1～80 位字母、数字、点、下划线或连字符，且以字母或数字开头。');
  if (provider && !model) throw new Error('--provider 必须与 --model 一起使用。');
  if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 3600000) throw new Error('超时范围须为 100～3600000 毫秒。');
  if (typeof title !== 'string' || !title.trim()) throw new Error('对话标题不能为空。');
  await mkdir(outputDir, { recursive: true });
  const eventsPath = resolve(outputDir, `${name}.events.jsonl`);
  const tracePath = resolve(outputDir, `${name}.trace.json`);
  const sessionPath = resolve(outputDir, `${name}.session.jsonl`);
  const file = await open(eventsPath, 'wx', 0o600);
  try {
    for (const path of [tracePath, sessionPath]) {
      const exists = await access(path).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
      if (exists) throw Object.assign(new Error('同名输出或 Pi 会话已存在。'), { code: 'EEXIST' });
    }
  } catch (error) { await file.close(); await unlink(eventsPath); throw error; }
  const recorder = new PiTraceRecorder();
  const origin = Date.now(), monotonicStart = performance.now();
  let bytes = 0, failure = null, completed = 0;
  // Terminal records are buffered with other records; bounded by the 10 MB import contract.
  const records = [];
  const record = event => {
    const entry = { recordedAt: new Date(origin + Math.floor(performance.now() - monotonicStart)).toISOString(), event };
    const line = JSON.stringify(entry) + '\n';
    if (bytes + Buffer.byteLength(line) > MAX_FILE_BYTES - 65536 || recorder.sequence > MAX_SPANS - 2) throw new Error('采集达到大小或调用数上限，请缩小对话范围。');
    recorder.ingest(entry); records.push(line); bytes += Buffer.byteLength(line);
  };
  try {
    record({ type: 'capture_start', id: name, title });
    for (let i = 0; i < prompts.length; i++) {
      if (signal?.aborted) { failure = '用户中断采集。'; break; }
      onProgress(`开始第 ${i + 1}/${prompts.length} 轮`);
      record({ type: 'capture_round_start', prompt: prompts[i] });
      const args = ['--mode', 'json', '--print', '--session', sessionPath, ...PI_RESOURCE_FLAGS, '--tools', tools];
      if (provider) args.push('--provider', provider);
      if (model) args.push('--model', model);
      args.push('--', prompts[i]);
      const result = await runPi({ executable, prefix, args, cwd, timeoutMs, signal, onEvent: record });
      // Reserve space for terminal events even when a stream reaches the limit.
      const end = { recordedAt: new Date(origin + Math.floor(performance.now() - monotonicStart)).toISOString(), event: { type: 'capture_round_end', ...(result.error ? { error: result.error } : {}) } };
      recorder.ingest(end); records.push(JSON.stringify(end) + '\n'); completed++;
      const lastModel = recorder.trace.spans.filter(span => span.round === i + 1 && span.type === 'model').at(-1);
      if (result.error || lastModel?.status !== 'success') {
        failure = result.error || 'Pi 返回失败或中断调用，请在轨迹详情中查看错误。'; break;
      }
    }
    if (!completed) throw new Error(failure || '没有完成任何轮次。');
    const end = { recordedAt: new Date(origin + Math.floor(performance.now() - monotonicStart)).toISOString(), event: { type: 'capture_end' } };
    recorder.ingest(end); records.push(JSON.stringify(end) + '\n');
    const trace = recorder.result();
    await file.writeFile(records.join(''));
    await writeFile(tracePath, JSON.stringify(trace, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return { trace, eventsPath, tracePath, sessionPath, error: failure };
  } finally { await file.close(); }
}
