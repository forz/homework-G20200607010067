import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { captureConversation, jsonLines, PI_RESOURCE_FLAGS } from '../lib/collector.mjs';
import { parseTrace, traceStats } from '../public/trace.js';

test('strict LF framing preserves Unicode separators and chunked records', () => {
  const values = [], reader = jsonLines(value => values.push(value));
  reader.push('{"text":"甲\u2028乙\u2029'); reader.push('丙"}\r\n{"ok":'); reader.push('true}\n'); reader.finish();
  assert.deepEqual(values, [{ text: '甲\u2028乙\u2029丙' }, { ok: true }]);
  assert.throws(() => { const r = jsonLines(() => {}); r.push('{}'); r.finish(); }, /截断/);
  assert.throws(() => jsonLines(() => {}, 3).push('1234'), /大小限制/);
});

// This fake process tests transport failures deterministically. It is never shipped as a real capture.
const fakePi = String.raw`
import { readFile, appendFile } from 'node:fs/promises';
const args = process.argv.slice(2);
const session = args[args.indexOf('--session') + 1];
const prompt = args.at(-1);
const prior = await readFile(session, 'utf8').catch(() => '');
const emit = value => process.stdout.write(JSON.stringify(value) + '\n');
if (prompt === 'hang') { setTimeout(() => {}, 30000); }
else if (prompt === 'malformed') { console.log('broken json'); }
else {
  emit({type:'session',id:'native-fixed-session'});
  emit({type:'message_start',message:{role:'assistant',model:'test-model'}});
  if (prompt === 'crash') process.exit(2);
  emit({type:'message_end',message:{role:'assistant',model:'test-model',content:[{type:'text',text:prior ? '已记得上一轮' : '首轮输入'},{type:'toolCall',id:'call-1',name:'read'}],usage:{totalTokens:12}}});
  emit({type:'tool_execution_start',toolCallId:'call-1',toolName:'read',args:{path:'example.txt'}});
  emit({type:'tool_execution_end',toolCallId:'call-1',toolName:'read',result:{content:[{type:'text',text:'示例内容'}]},isError:false});
  emit({type:'agent_end',willRetry:false});
  emit({type:'agent_settled',aborted:false});
  await appendFile(session, JSON.stringify({prompt,args})+'\n');
}
`;
async function fixture(run) {
  const cwd = await mkdtemp(resolve(tmpdir(), 'pi-trace-test-'));
  const fake = resolve(cwd, 'fake-pi.mjs'); await writeFile(fake, fakePi);
  try { await run({ cwd, executable: process.execPath, prefix: [fake], outputDir: resolve(cwd, 'output'), name: 'test', timeoutMs: 5000 }); }
  finally { await rm(cwd, { recursive: true, force: true }); }
}
test('collector reuses a native session across prompts and produces importable JSON/JSONL', async () => fixture(async options => {
  const result = await captureConversation({ ...options, prompts: ['first', 'second'] });
  assert.equal(result.error, null);
  assert.equal(traceStats(result.trace).rounds, 2);
  assert.equal(result.trace.piSessionId, 'native-fixed-session');
  assert.equal(result.trace.spans.find(s => s.round === 2 && s.type === 'model').content, '已记得上一轮');
  assert.deepEqual(parseTrace(await readFile(result.eventsPath, 'utf8')), parseTrace(await readFile(result.tracePath, 'utf8')));
  const sessions = (await readFile(result.sessionPath, 'utf8')).trim().split('\n').map(JSON.parse);
  for (const entry of sessions) for (const flag of PI_RESOURCE_FLAGS) assert.ok(entry.args.includes(flag), `missing ${flag}`);
  await assert.rejects(captureConversation({ ...options, prompts: ['overwrite'] }), { code: 'EEXIST' });
}));
for (const [prompt, error] of [['crash', /退出码/], ['malformed', /解析失败/], ['hang', /超过/]]) {
  test(`collector preserves a valid failed trace after ${prompt}`, async () => fixture(async options => {
    const result = await captureConversation({ ...options, prompts: [prompt, 'must-not-run'], timeoutMs: prompt === 'hang' ? 100 : 5000 });
    assert.match(result.error, error);
    assert.equal(traceStats(result.trace).rounds, 1);
    assert.ok(traceStats(result.trace).errors + traceStats(result.trace).cancelled > 0);
    assert.deepEqual(parseTrace(await readFile(result.eventsPath, 'utf8')), result.trace);
  }));
}
test('missing Pi executable is recorded as an error', async () => fixture(async options => {
  const result = await captureConversation({ ...options, executable: resolve(options.cwd, 'missing-pi'), prefix: [], prompts: ['hello'] });
  assert.match(result.error, /无法启动 Pi/); assert.equal(traceStats(result.trace).errors, 1);
}));
test('validates prompt and output arguments before execution', async () => {
  await assert.rejects(captureConversation({ name: 'bad', prompts: [] }), /1～50/);
  await assert.rejects(captureConversation({ name: '../escape', prompts: ['x'] }), /输出名称/);
  await assert.rejects(captureConversation({ name: 'valid', prompts: ['x'], provider: 'missing' }), /--model/);
});
test('does not resume or overwrite pre-existing native session output', async () => fixture(async options => {
  const { mkdir } = await import('node:fs/promises');
  await mkdir(options.outputDir, { recursive: true });
  const session = resolve(options.outputDir, 'test.session.jsonl');
  await writeFile(session, 'existing unrelated conversation');
  await assert.rejects(captureConversation({ ...options, prompts: ['first'] }), { code: 'EEXIST' });
  assert.equal(await readFile(session, 'utf8'), 'existing unrelated conversation');
  await assert.rejects(readFile(resolve(options.outputDir, 'test.events.jsonl')), { code: 'ENOENT' });
}));
