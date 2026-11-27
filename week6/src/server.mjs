import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { Counter, Histogram, Registry } from '@prometheus-io/client';
import { runAgent } from './pi.mjs';

const runTimeoutMs = Number(process.env.AGENT_RUN_TIMEOUT_MS ?? 90_000);
if (!Number.isInteger(runTimeoutMs) || runTimeoutMs < 1 || runTimeoutMs > 2_147_483_647) {
  throw new Error('AGENT_RUN_TIMEOUT_MS must be a positive timer interval in milliseconds.');
}

const metrics = new Registry();
const runs = new Counter({
  name: 'agent_runs_total',
  help: 'Agent runs that reached a terminal state.',
  labelNames: ['status', 'tenant'],
  registers: [metrics],
});
const duration = new Histogram({
  name: 'agent_run_duration_ms',
  help: 'Agent run duration in milliseconds.',
  labelNames: ['status'],
  buckets: [100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000, 90000],
  registers: [metrics],
});

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readRunInput(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 64 * 1024) return { error: 'body_too_large' };
    chunks.push(chunk);
  }

  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return { error: 'invalid_json' };
  }

  const { input, tenant } = body ?? {};
  if (typeof input !== 'string' || !input.trim() ||
      typeof tenant !== 'string' || !tenant.trim() || tenant.trim().length > 64) {
    return { error: 'invalid_input_or_tenant' };
  }

  return { input, tenant: tenant.trim() };
}

async function postRun(req, res) {
  const { input, tenant, error } = await readRunInput(req);
  if (res.destroyed) return;
  if (error === 'body_too_large') {
    res.setHeader('Connection', 'close');
    return sendJson(res, 413, { error });
  }
  if (error) return sendJson(res, 400, { error });

  const runId = randomUUID();
  const start = performance.now();
  const timeout = AbortSignal.timeout(runTimeoutMs);
  const client = new AbortController();
  const onClose = () => client.abort();
  res.once('close', onClose);

  let httpStatus = 200;
  let result;
  try {
    const output = await runAgent(input, AbortSignal.any([timeout, client.signal]));
    if (output) {
      result = { run_id: runId, status: 'completed', output };
    } else {
      httpStatus = 502;
      result = { run_id: runId, status: 'failed', output: null, error: 'empty_output' };
    }
  } catch {
    httpStatus = timeout.aborted ? 504 : 502;
    let code = 'model_failed';
    if (timeout.aborted) code = 'run_timeout';
    if (client.signal.aborted) code = 'client_disconnected';
    result = { run_id: runId, status: 'failed', output: null, error: code };
  } finally {
    res.off('close', onClose);
  }

  runs.inc({ status: result.status, tenant });
  duration.observe({ status: result.status }, performance.now() - start);
  if (result.error) console.warn(`run_id=${runId} error=${result.error}`);
  if (!res.destroyed) sendJson(res, httpStatus, result);
}

async function handleRequest(req, res) {
  const path = req.url.split('?', 1)[0];
  if (req.method === 'GET' && path === '/health') {
    return sendJson(res, 200, { status: 'ok' });
  }
  if (req.method === 'GET' && path === '/metrics') {
    res.writeHead(200, { 'Content-Type': metrics.contentType });
    return res.end(await metrics.metrics());
  }
  if (req.method === 'POST' && path === '/v1/runs') {
    return postRun(req, res);
  }
  return sendJson(res, 404, { error: 'not_found' });
}

const server = createServer({ requestTimeout: 30_000 }, (req, res) => {
  handleRequest(req, res).catch(() => {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    sendJson(res, 500, { error: 'internal_error' });
  });
});

server.listen(8080, '0.0.0.0', () => console.info('PI Agent listening on 0.0.0.0:8080'));
