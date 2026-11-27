import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InMemoryCredentialStore } from '@earendil-works/pi-ai';
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';

const provider = 'litellm';
const modelId = 'deepseek-flash';
const cwd = process.cwd();
const agentDir = join(tmpdir(), 'week6-pi-agent');

const modelRuntime = await ModelRuntime.create({
  credentials: new InMemoryCredentialStore(),
  modelsPath: null,
});
modelRuntime.registerProvider(provider, {
  baseUrl: new URL('/v1', process.env.GATEWAY_BASE_URL ?? 'http://gateway:4000').href,
  api: 'openai-completions',
  apiKey: '$GATEWAY_API_KEY',
  models: [{
    id: modelId,
    name: modelId,
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 4096,
    compat: { supportsDeveloperRole: false, supportsStore: false },
  }],
});
const model = modelRuntime.getModel(provider, modelId);

if (!process.env.GATEWAY_API_KEY || !model) {
  throw new Error('PI requires GATEWAY_API_KEY and the configured gateway model.');
}

export async function runAgent(input, signal) {
  const settingsManager = SettingsManager.inMemory({ retry: { enabled: false } });
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noContextFiles: true,
    noSkills: true,
    noExtensions: true,
    noPromptTemplates: true,
    noThemes: true,
    systemPrompt: '你是一个问答助手。请用用户使用的语言简洁回答。',
  });
  await resourceLoader.reload();
  signal.throwIfAborted();

  const { session } = await createAgentSession({
    agentDir,
    model,
    modelRuntime,
    resourceLoader,
    settingsManager,
    sessionManager: SessionManager.inMemory(cwd),
    noTools: 'all',
    thinkingLevel: 'off',
  });

  const abort = () => { void session.abort().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    await session.prompt(input, { expandPromptTemplates: false });
    signal.throwIfAborted();

    const answer = session.messages.findLast(message => message.role === 'assistant');
    if (!answer || answer.stopReason !== 'stop') {
      throw new Error('PI did not finish its model turn.');
    }

    return answer.content
      .filter(part => part.type === 'text')
      .map(part => part.text)
      .join('')
      .trim();
  } finally {
    signal.removeEventListener('abort', abort);
    session.dispose();
  }
}
