import { chromium } from 'playwright';
import { createTraceServer } from './server.mjs';

export async function withBrowser(run) {
  const server = createTraceServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });
    await run({ browser, url });
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
}
