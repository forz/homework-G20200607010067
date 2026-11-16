import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { captureConversation } from '../lib/collector.mjs';

const help = `Pi 对话轨迹采集器\n\n用法：npm run capture -- --prompts examples/prompts.json --name my-trace\n\n--prompts <文件>   包含多轮用户输入的 JSON 字符串数组（必填）\n--name <名称>      输出文件前缀，默认按当前时间生成\n--title <标题>     中文对话标题\n--provider <名称>  覆盖 Pi 默认供应商（须配合 --model）\n--model <模型>     覆盖 Pi 默认模型\n--tools <列表>     允许 Pi 使用的工具，默认 read\n--timeout <毫秒>   每轮超时，默认 120000\n--help             查看帮助\n\n输出：output/<名称>.trace.json、.events.jsonl、.session.jsonl\n启动时禁用扩展、skills、提示词模板、主题和 MCP，不修改用户全局配置。`;
try {
  const { values } = parseArgs({ options: Object.fromEntries(['prompts', 'name', 'title', 'provider', 'model', 'tools', 'timeout'].map(key => [key, { type: 'string' }]).concat([['help', { type: 'boolean' }]])), strict: true });
  if (values.help) console.log(help);
  else {
    if (!values.prompts) throw new Error('请通过 --prompts 指定输入文件。使用 --help 查看示例。');
    const prompts = JSON.parse(await readFile(values.prompts, 'utf8'));
    const controller = new AbortController();
    const interrupt = () => controller.abort();
    process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
    try {
      const result = await captureConversation({ prompts, name: values.name || `pi-${new Date().toISOString().replace(/[:.]/g, '-')}`, title: values.title || 'Pi 项目说明对话', provider: values.provider, model: values.model, tools: values.tools || 'read', timeoutMs: values.timeout == null ? 120000 : Number(values.timeout), signal: controller.signal, onProgress: console.log });
      console.log(`轨迹已保存：${result.tracePath}\n事件已保存：${result.eventsPath}`);
      if (result.error) { console.error(result.error); process.exitCode = 1; }
    } finally { process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', interrupt); }
  }
} catch (error) { console.error(`采集失败：${error.code === 'EEXIST' ? '同名输出已存在，请更换 --name，已有文件未覆盖。' : error.message}`); process.exitCode = 1; }
