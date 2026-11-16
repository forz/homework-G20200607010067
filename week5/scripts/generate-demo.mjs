import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { validateTrace, traceStats } from '../public/trace.js';

const epoch = Date.parse('2026-11-16T06:30:00.000Z');
const at = seconds => new Date(epoch + seconds * 1000).toISOString();
const spans = [];
function add(id, round, type, name, start, end, content, parentId, extra = {}) {
  spans.push({ id, round, type, name, startedAt: at(start), endedAt: at(end), status: 'success', content, ...(parentId ? { parentId } : {}), ...extra });
}
add('r1-input', 1, 'input', '用户输入', 0, 0, '登录接口在缺少用户名时返回 500，请定位原因并提出修复方案。');
add('r1-model-1', 1, 'model', 'deepseek-flash', .12, 2.7, '我会先查看登录处理逻辑与已有测试，确认缺少用户名时的实际行为。', 'r1-input', { tokens: 1820 });
add('r1-read-auth', 1, 'tool', 'read · 登录处理逻辑', 2.8, 3.5, 'export function login(body) {\n  const username = body.username.trim();\n  return authenticate(username, body.password);\n}\n\n问题线索：username 为空时直接调用 trim()。', 'r1-model-1', { input: { path: 'src/auth/login.js' } });
add('r1-read-test', 1, 'tool', 'read · 接口测试', 2.85, 3.2, '当前测试覆盖正常登录和错误密码，尚未覆盖缺失用户名的请求。', 'r1-model-1', { input: { path: 'tests/login.test.js' } });
add('r1-model-2', 1, 'model', 'deepseek-flash', 3.6, 5.8, '先运行接口测试，复现错误并观察异常堆栈。', 'r1-input', { tokens: 1360 });
add('r1-bash-fail', 1, 'tool', 'bash · 复现异常', 5.9, 7.4, 'FAIL tests/login.test.js\n缺少用户名应返回 400\nExpected: 400\nReceived: 500\nTypeError: Cannot read properties of undefined (reading \'trim\')\n    at login (src/auth/login.js:2:34)', 'r1-model-2', { input: { command: 'npm test -- login' }, status: 'error', error: '退出码 1：缺少参数导致 TypeError，响应为 500。' });
add('r1-model-3', 1, 'model', 'deepseek-flash', 7.6, 9.5, '已复现。异常发生在读取 username 后直接调用 trim()，需要在认证前校验输入。继续检查统一错误响应约定。', 'r1-input', { tokens: 1540 });
add('r1-read-response', 1, 'tool', 'read · 错误响应约定', 9.6, 10, '参数错误返回 HTTP 400，响应格式：{ "code": "INVALID_INPUT", "message": "用户名不能为空" }。', 'r1-model-3', { input: { path: 'docs/api-errors.md' } });
add('r1-model-4', 1, 'model', 'deepseek-flash', 10.2, 12.5, '定位完成：username 缺失、为 null 或非字符串时，trim() 会抛异常。建议增加类型与非空校验，返回统一的 400 错误；补充缺失、空白和非字符串三个边界用例。', 'r1-input', { tokens: 1680 });
add('r2-input', 2, 'input', '用户输入', 17, 17, '按这个方案修复，补上边界测试，并确认正常登录不受影响。');
add('r2-model-1', 2, 'model', 'deepseek-flash', 17.1, 20, '我会先在登录入口添加输入校验，再补充回归测试。', 'r2-input', { tokens: 2040 });
add('r2-edit', 2, 'tool', 'edit · 参数校验与测试', 20.1, 20.5, '已更新 src/auth/login.js：校验 username 的类型与 trim() 后的长度。\n已更新 tests/login.test.js：新增缺失、null、纯空白和数字输入用例。', 'r2-model-1', { input: { path: 'src/auth/login.js', change: '在调用 trim() 前验证字符串类型，非法参数返回 400。' } });
add('r2-model-2', 2, 'model', 'deepseek-flash', 20.6, 23, '修改完成，现在运行完整测试，确认正常登录、密码错误和新增边界条件。', 'r2-input', { tokens: 1490 });
add('r2-test', 2, 'tool', 'bash · 回归测试', 23.2, 26.6, 'PASS tests/login.test.js\n✓ 正常登录返回 200\n✓ 密码错误返回 401\n✓ 缺失用户名返回 400\n✓ null 用户名返回 400\n✓ 纯空白用户名返回 400\n✓ 非字符串用户名返回 400\n\nTests: 6 passed, 6 total', 'r2-model-2', { input: { command: 'npm test' } });
add('r2-model-3', 2, 'model', 'deepseek-flash', 26.8, 29.5, '修复已完成，6 个测试全部通过。非法用户名统一返回 400，正常登录与密码错误的响应保持符合既有约定。', 'r2-input', { tokens: 1890 });
add('r3-input', 3, 'input', '用户输入', 34, 34, '请检查最终改动，并补一份修复说明。');
add('r3-model-1', 3, 'model', 'deepseek-flash', 34.1, 37, '我会检查最终差异，确认变更范围与测试结果一致，再记录问题原因和验证方法。', 'r3-input', { tokens: 2130 });
add('r3-diff', 3, 'tool', 'bash · 检查最终差异', 37.1, 40.5, 'src/auth/login.js | 8 +++++++-\ntests/login.test.js | 28 ++++++++++++++++++++++++++++\n\n检查通过：改动限于输入校验与测试，无额外依赖。', 'r3-model-1', { input: { command: 'git diff --check && git diff --stat' } });
add('r3-model-2', 3, 'model', 'deepseek-flash', 40.7, 43.2, '最终差异检查通过。将问题原因、修复策略和回归验证结果写入说明文档。', 'r3-input', { tokens: 1770 });
add('r3-write', 3, 'tool', 'write · 修复说明', 43.3, 44, '已写入 docs/login-fix.md：\n1. 原因：未验证 username 类型。\n2. 修复：认证前校验，非法请求返回 400。\n3. 验证：6 个测试通过，差异检查通过。', 'r3-model-2', { input: { path: 'docs/login-fix.md' } });
add('r3-model-3', 3, 'model', 'deepseek-flash', 44.1, 48.6, '检查完成，修复说明已补充。登录接口现在能正确处理缺失、空白和非字符串用户名；正常登录不受影响。测试与差异检查均通过，可按文档进行验收。', 'r3-input', { tokens: 2700 });
const trace = validateTrace({ version: 1, id: 'demo-login-20261116', title: '修复登录接口的异常响应', agent: 'Pi', source: 'demo', startedAt: at(0), endedAt: at(48.6), spans });
await writeFile(fileURLToPath(new URL('../examples/demo.json', import.meta.url)), JSON.stringify(trace, null, 2) + '\n');
console.log('已生成合成示例：', traceStats(trace));
