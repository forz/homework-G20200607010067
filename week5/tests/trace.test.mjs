import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseTrace, validateTrace, traceStats, duration, formatDuration, PiTraceRecorder } from '../public/trace.js';

const demo = JSON.parse(await readFile(new URL('../examples/demo.json', import.meta.url), 'utf8'));
const copy = () => structuredClone(demo);
const time = ms => new Date(Date.parse('2026-11-16T00:00:00Z') + ms).toISOString();
export function eventFixture({ aborted = false, failure = false } = {}) {
  const events = [
    [0, { type: 'capture_start', id: 'test-pi', title: '测试采集事件' }],
    [10, { type: 'capture_round_start', prompt: '读取示例' }],
    [20, { type: 'session', id: 'same-pi-session' }],
    [30, { type: 'message_start', message: { role: 'assistant', model: 'test-model' } }],
    [50, { type: 'message_end', message: { role: 'assistant', model: 'test-model', content: [{ type: 'text', text: '检查文件' }, { type: 'toolCall', id: 'tool-1', name: 'read' }, { type: 'toolCall', id: 'tool-2', name: 'read' }], usage: { input: 10, output: 5 } } }],
    [55, { type: 'tool_execution_start', toolCallId: 'tool-1', toolName: 'read', args: { path: 'a.txt' } }],
    [55, { type: 'tool_execution_start', toolCallId: 'tool-2', toolName: 'read', args: { path: 'b.txt' } }],
  ];
  if (!aborted) events.push(
    [75, { type: 'tool_execution_end', toolCallId: 'tool-1', result: { content: [{ type: 'text', text: failure ? '读取失败' : '文件内容' }] }, isError: failure, durationMs: 18 }],
    [85, { type: 'tool_execution_end', toolCallId: 'tool-2', result: { content: [{ type: 'text', text: '另一个文件' }] }, isError: false }],
    [90, { type: 'agent_end', willRetry: true }],
    [95, { type: 'agent_end', willRetry: false }],
    [100, { type: 'agent_settled', aborted: false }],
  );
  events.push([110, { type: 'capture_round_end', ...(aborted ? { error: '测试中断' } : {}) }], [120, { type: 'capture_end' }]);
  return events.map(([ms, event]) => ({ recordedAt: time(ms), event }));
}

test('deterministic demo totals and timing include idle gaps, not sum of calls', () => {
  assert.deepEqual(traceStats(validateTrace(demo)), { duration: 48600, rounds: 3, calls: 18, models: 10, tools: 8, errors: 1, cancelled: 0, tokens: 18420, hasTokens: true });
  assert.equal(duration(demo.spans.find(s => s.id === 'r1-bash-fail')), 1500);
  assert.equal(demo.spans.filter(s => s.round === 2 && s.type === 'input').length, 1);
});
test('sorts imported spans chronologically and preserves parallel tool intervals', () => {
  const value = copy(); value.spans.reverse();
  const result = validateTrace(value);
  assert.equal(result.spans[0].id, 'r1-input');
  const [a, b] = result.spans.filter(s => s.id === 'r1-read-auth' || s.id === 'r1-read-test');
  assert.ok(Date.parse(a.startedAt) <= Date.parse(b.startedAt) && Date.parse(b.endedAt) < Date.parse(a.endedAt));
  assert.equal(value.spans[0].id, 'r3-model-3');
});
for (const [label, mutate, expected] of [
  ['duplicate IDs', t => { t.spans[1].id = t.spans[0].id; }, /重复/],
  ['negative span duration', t => { t.spans[1].endedAt = t.startedAt; }, /起止时间/],
  ['outside conversation bounds', t => { t.spans[0].startedAt = '2020-01-01T00:00:00Z'; }, /范围/],
  ['missing timezone', t => { t.startedAt = '2026-11-16T06:30:00'; }, /时区/],
  ['missing parent', t => { t.spans[1].parentId = 'missing'; }, /父调用/],
  ['self parent', t => { t.spans[1].parentId = t.spans[1].id; }, /自身/],
  ['cross-round parent', t => { t.spans[10].parentId = t.spans[0].id; }, /轮次/],
  ['missing round input', t => { t.spans[0].type = 'model'; }, /用户输入/],
  ['noncontiguous rounds', t => { for (const s of t.spans) if (s.round === 3) s.round = 4; }, /连续/],
  ['invalid status', t => { t.spans[1].status = 'pending'; }, /状态/],
  ['prototype type', t => { t.spans[1].type = '__proto__'; }, /类型/],
  ['invalid token count', t => { t.spans[1].tokens = -1; }, /tokens/],
  ['too many spans', t => { t.spans = Array(3001).fill(t.spans[0]); }, /调用数/],
]) test(`rejects ${label}`, () => { const value = copy(); mutate(value); assert.throws(() => validateTrace(value), expected); });
test('rejects cycles even if their start timestamps are equal', () => {
  const t = copy(); const a = t.spans[1], b = t.spans[2];
  b.startedAt = a.startedAt; a.parentId = b.id; b.parentId = a.id;
  assert.throws(() => validateTrace(t), /循环/);
});
test('timestamped Pi events produce actual durations, tokens and causal parents', () => {
  const trace = parseTrace(eventFixture().map(JSON.stringify).join('\n'));
  assert.equal(trace.source, 'pi'); assert.equal(trace.piSessionId, 'same-pi-session');
  assert.equal(traceStats(trace).rounds, 1); assert.equal(traceStats(trace).calls, 3);
  assert.equal(trace.spans[1].tokens, 15);
  assert.equal(trace.spans[2].parentId, trace.spans[1].id);
  assert.equal(duration(trace.spans[2]), 20); assert.equal(trace.spans[2].nativeDurationMs, 18);
});
test('Pi failure and interrupted open calls are preserved', () => {
  const parse = flags => parseTrace(eventFixture(flags).map(JSON.stringify).join('\n'));
  assert.equal(traceStats(parse({ failure: true })).errors, 1);
  const interrupted = parse({ aborted: true });
  assert.equal(traceStats(interrupted).cancelled, 2);
  assert.equal(duration(interrupted.spans[2]), 55);
});
test('rejects raw, incomplete, malformed and oversized input', () => {
  assert.throws(() => parseTrace('{"type":"session"}\n{"type":"agent_end"}'), /recordedAt/);
  assert.throws(() => parseTrace(eventFixture().slice(0, -1).map(JSON.stringify).join('\n')), /capture_end/);
  assert.throws(() => parseTrace('not json\n{}'), /第 1 行/);
  assert.throws(() => parseTrace(' '.repeat(10 * 1024 * 1024 + 1)), /10 MB/);
});
test('rejects duplicate round end, events after end, backwards time and changed Pi session', () => {
  const ingest = entries => { const r = new PiTraceRecorder(); for (const e of entries) r.ingest(e); return r.result(); };
  const events = eventFixture();
  assert.throws(() => ingest([...events.slice(0, -1), events.at(-2), events.at(-1)]), /重复结束/);
  assert.throws(() => ingest([...events, events.at(-1)]), /多余事件/);
  const backwards = structuredClone(events); backwards[4].recordedAt = time(0);
  assert.throws(() => ingest(backwards), /倒退/);
  assert.throws(() => ingest([...events.slice(0, -1), { recordedAt: time(115), event: { type: 'session', id: 'different' } }, events.at(-1)]), /ID 发生变化/);
});
test('format durations around unit boundaries', () => {
  assert.equal(formatDuration(0), '0 毫秒'); assert.equal(formatDuration(1000), '1.00 秒'); assert.equal(formatDuration(61500), '1 分 1.50 秒');
});
test('sanitized real Pi event fixture reproduces the delivered canonical trace', async () => {
  const events = parseTrace(await readFile(new URL('../examples/real-pi.events.jsonl', import.meta.url), 'utf8'));
  const canonical = parseTrace(await readFile(new URL('../examples/real-pi.json', import.meta.url), 'utf8'));
  delete canonical.note;
  assert.deepEqual(events, canonical);
  assert.deepEqual(traceStats(canonical), { duration: 4365, rounds: 2, calls: 4, models: 3, tools: 1, errors: 0, cancelled: 0, tokens: 4907, hasTokens: true });
});
