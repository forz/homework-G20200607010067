// Shared by the browser, collector and tests. All timestamps use ISO 8601.
export const TYPES = { input: '用户输入', model: '模型调用', tool: '工具调用' };
export const STATUSES = { success: '已完成', error: '失败', cancelled: '已中断' };
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_SPANS = 3000;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const date = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const string = value => typeof value === 'string';
const assert = (condition, message) => { if (!condition) throw new Error(message); };
export const duration = span => Date.parse(span.endedAt) - Date.parse(span.startedAt);
export function formatDuration(ms) {
  if (ms < 1000) return `${Math.round(ms)} 毫秒`;
  if (ms < 60000) return `${(ms / 1000).toFixed(2)} 秒`;
  return `${Math.floor(ms / 60000)} 分 ${((ms % 60000) / 1000).toFixed(2)} 秒`;
}
export function validateTrace(value) {
  assert(object(value) && value.version === 1, '轨迹格式错误：version 必须为 1。');
  for (const key of ['id', 'title', 'agent', 'source']) assert(string(value[key]) && value[key].trim(), `轨迹缺少 ${key}。`);
  assert(['demo', 'pi', 'import'].includes(value.source), 'source 必须为 demo、pi 或 import。');
  assert(date(value.startedAt) && date(value.endedAt), '对话开始、结束时间必须为带时区的 ISO 时间。');
  assert(duration(value) >= 0, '对话结束时间不能早于开始时间。');
  assert(Array.isArray(value.spans) && value.spans.length > 0 && value.spans.length <= MAX_SPANS, `调用数必须为 1～${MAX_SPANS}。`);
  const byId = new Map();
  const rounds = new Set();
  const inputs = new Map();
  for (const span of value.spans) {
    assert(object(span) && string(span.id) && span.id, '每次调用必须有非空 id。');
    assert(!byId.has(span.id), `调用 id 重复：${span.id}`);
    assert(Object.hasOwn(TYPES, span.type) && Object.hasOwn(STATUSES, span.status), `调用 ${span.id} 的类型或状态无效。`);
    assert(Number.isInteger(span.round) && span.round > 0, `调用 ${span.id} 的轮次必须为正整数。`);
    assert(string(span.name) && span.name && string(span.content), `调用 ${span.id} 缺少名称或内容。`);
    assert(date(span.startedAt) && date(span.endedAt) && duration(span) >= 0, `调用 ${span.id} 的起止时间无效。`);
    assert(Date.parse(span.startedAt) >= Date.parse(value.startedAt) && Date.parse(span.endedAt) <= Date.parse(value.endedAt), `调用 ${span.id} 超出对话时间范围。`);
    assert(span.parentId == null || string(span.parentId), `调用 ${span.id} 的 parentId 无效。`);
    if (span.tokens != null) assert(Number.isInteger(span.tokens) && span.tokens >= 0, `调用 ${span.id} 的 tokens 必须为非负整数。`);
    if (span.error != null) assert(string(span.error), `调用 ${span.id} 的错误信息必须为文本。`);
    byId.set(span.id, span);
    rounds.add(span.round);
    if (span.type === 'input') inputs.set(span.round, (inputs.get(span.round) || 0) + 1);
  }
  assert([...rounds].every(round => round <= rounds.size && inputs.get(round) === 1), '轮次须从 1 连续编号，且每轮恰好有一条用户输入。');
  for (const span of value.spans) {
    if (span.parentId != null) {
      const parent = byId.get(span.parentId);
      assert(parent && parent.id !== span.id, `调用 ${span.id} 的父调用不存在或指向自身。`);
      assert(parent.round === span.round && Date.parse(parent.startedAt) <= Date.parse(span.startedAt), `调用 ${span.id} 的父调用轮次或时间无效。`);
      const visited = new Set([span.id]);
      let ancestor = parent;
      while (ancestor) {
        assert(!visited.has(ancestor.id), '父子调用关系存在循环。');
        visited.add(ancestor.id);
        ancestor = byId.get(ancestor.parentId);
      }
    }
  }
  return { ...value, spans: [...value.spans].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)) };
}

export function traceStats(trace) {
  const models = trace.spans.filter(span => span.type === 'model');
  return {
    duration: duration(trace), rounds: new Set(trace.spans.map(span => span.round)).size,
    calls: trace.spans.filter(span => span.type !== 'input').length,
    models: models.length, tools: trace.spans.filter(span => span.type === 'tool').length,
    errors: trace.spans.filter(span => span.status === 'error').length,
    cancelled: trace.spans.filter(span => span.status === 'cancelled').length,
    tokens: models.reduce((sum, span) => sum + (span.tokens || 0), 0),
    hasTokens: models.some(span => span.tokens != null),
  };
}

function textContent(content) {
  if (string(content)) return content;
  return Array.isArray(content) ? content.filter(block => block.type === 'text').map(block => block.text).join('\n') : '';
}

// The timed envelope is added by our collector; raw Pi JSONL lacks sufficient
// timing for truthful model/tool durations and is deliberately rejected.
export class PiTraceRecorder {
  constructor() { this.trace = null; this.round = 0; this.sequence = 0; this.models = new Map(); this.tools = new Map(); this.completedRounds = 0; this.roundOpen = false; }
  ingest({ recordedAt, event }) {
    assert(date(recordedAt) && object(event) && string(event.type), '请导入本项目采集的带 recordedAt 时间戳的 Pi JSONL，或标准轨迹 JSON；原始 Pi 会话文件缺少精确调用计时。');
    const at = recordedAt;
    if (event.type === 'capture_start') {
      assert(!this.trace, '一个文件只能包含一次完整对话。');
      this.trace = { version: 1, id: event.id, title: event.title, agent: 'Pi', source: 'pi', startedAt: at, endedAt: at, spans: [] };
      return;
    }
    assert(this.trace, 'JSONL 缺少 capture_start 采集头。');
    assert(!this.finished, 'capture_end 后存在多余事件。');
    assert(Date.parse(at) >= Date.parse(this.trace.endedAt), '采集事件时间倒退。');
    this.trace.endedAt = at;
    const add = data => {
      const span = { id: `s${++this.sequence}`, round: this.round, startedAt: at, endedAt: at, status: 'success', ...data };
      this.trace.spans.push(span);
      return span;
    };
    if (event.type === 'capture_round_start') {
      assert(!this.roundOpen && !this.activeModel && !this.tools.size, '上一轮仍有未结束的调用或缺少轮次结束事件。');
      assert(string(event.prompt) && event.prompt.trim(), '用户输入必须为非空文本。');
      this.roundOpen = true;
      this.round++;
      this.input = add({ type: 'input', name: '用户输入', content: event.prompt });
      this.completed = false;
    } else if (event.type === 'session') {
      // A continued multi-round capture must keep the same native Pi session.
      assert(!this.trace.piSessionId || this.trace.piSessionId === event.id, 'Pi 原生会话 ID 发生变化，无法合并为一次对话。');
      this.trace.piSessionId = event.id;
    } else if (event.type === 'message_start' && event.message?.role === 'assistant') {
      assert(this.roundOpen && this.input && !this.activeModel, '模型事件缺少用户输入或存在重复开始。');
      this.activeModel = add({ type: 'model', name: event.message.model || 'Pi 模型', content: '', parentId: this.input.id });
    } else if (event.type === 'message_update' && this.activeModel && event.assistantMessageEvent?.type === 'text_delta') {
      this.activeModel.content += event.assistantMessageEvent.delta || '';
    } else if (event.type === 'message_end' && event.message?.role === 'assistant') {
      assert(this.activeModel, '模型结束事件缺少对应的开始事件。');
      const message = event.message;
      const span = this.activeModel;
      span.endedAt = at;
      span.name = message.model || span.name;
      const calls = (Array.isArray(message.content) ? message.content : []).filter(block => block.type === 'toolCall');
      span.content = textContent(message.content) || (calls.length ? `请求工具：${calls.map(call => call.name).join('、')}` : '（模型未返回文本）');
      for (const call of calls) this.models.set(call.id, span.id);
      if (message.usage) span.tokens = message.usage.totalTokens ?? ((message.usage.input || 0) + (message.usage.output || 0) + (message.usage.cacheRead || 0) + (message.usage.cacheWrite || 0));
      if (['error', 'aborted'].includes(message.stopReason)) {
        span.status = message.stopReason === 'error' ? 'error' : 'cancelled';
        span.error = message.errorMessage || '模型调用中断';
      }
      this.activeModel = null;
    } else if (event.type === 'tool_execution_start') {
      assert(this.roundOpen && this.input && string(event.toolCallId) && !this.tools.has(event.toolCallId), '工具调用重复或缺少用户输入。');
      const parentId = this.models.get(event.toolCallId);
      assert(parentId, '工具调用缺少对应的模型工具请求。');
      this.tools.set(event.toolCallId, add({ type: 'tool', name: event.toolName, parentId, content: '', input: event.args ?? {} }));
    } else if (event.type === 'tool_execution_end') {
      const span = this.tools.get(event.toolCallId);
      assert(span, '工具结束事件缺少对应的开始事件。');
      span.endedAt = at;
      span.content = textContent(event.result?.content) || '（工具未返回文本）';
      if (Number.isFinite(event.durationMs) && event.durationMs >= 0) span.nativeDurationMs = event.durationMs;
      if (event.isError) { span.status = 'error'; span.error = span.content; }
      this.tools.delete(event.toolCallId);
    } else if (event.type === 'agent_end') {
      // Older Pi releases have no agent_settled; the collector also checks exit.
      this.completed = !event.willRetry;
    } else if (event.type === 'agent_settled') {
      this.completed = !event.aborted;
    } else if (event.type === 'capture_round_end') {
      assert(this.roundOpen, '轮次结束事件缺少对应的用户输入，或重复结束。');
      if (event.error || !this.completed || this.activeModel || this.tools.size || !this.trace.spans.some(span => span.round === this.round && span.type === 'model')) {
        const error = event.error || 'Pi 未正常完成本轮对话';
        for (const span of [this.activeModel, ...this.tools.values()].filter(Boolean)) {
          Object.assign(span, { endedAt: at, status: 'cancelled', error });
        }
        if (!this.activeModel && !this.tools.size) add({ type: 'model', name: 'Pi 运行错误', content: error, error, status: 'error', parentId: this.input.id });
        this.activeModel = null;
        this.tools.clear();
      }
      this.completedRounds++;
      this.roundOpen = false;
    } else if (event.type === 'capture_end') {
      assert(this.round > 0 && !this.roundOpen && this.completedRounds === this.round, '采集缺少轮次结束事件或用户输入。');
      this.finished = true;
    }
  }
  result() {
    assert(this.finished, '采集文件未完成：缺少 capture_end。');
    return validateTrace(this.trace);
  }
}

export function parseTrace(text) {
  assert(new TextEncoder().encode(text).length <= MAX_FILE_BYTES, '文件超过 10 MB，请缩小采集范围。');
  let value;
  try { value = JSON.parse(text); } catch { /* JSONL has multiple records. */ }
  if (value !== undefined) return validateTrace(value);
  const recorder = new PiTraceRecorder();
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].trim()) continue;
    let entry;
    try { entry = JSON.parse(lines[index]); } catch { throw new Error(`第 ${index + 1} 行不是有效 JSON。`); }
    recorder.ingest(entry);
  }
  return recorder.result();
}
