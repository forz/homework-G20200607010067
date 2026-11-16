import { mkdir } from 'node:fs/promises';
import { withBrowser } from './browser-utils.mjs';

await mkdir('docs/screenshots', { recursive: true });
await withBrowser(async ({ browser, url }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 1, timezoneId: 'Asia/Shanghai' });
  await page.goto(url);
  await page.locator('.call-row').first().waitFor();
  await page.screenshot({ path: 'docs/screenshots/desktop.png', fullPage: true });
  await page.locator('[data-type="tool"]').click();
  await page.locator('#status-filter').selectOption('error');
  await page.locator('#call-r1-bash-fail').click();
  await page.screenshot({ path: 'docs/screenshots/error-detail.png', fullPage: true });
  await page.getByRole('button', { name: 'Pi 读取项目并说明启动方式', exact: false }).first().click();
  await page.locator('#trace-title').filter({ hasText: 'Pi 读取项目并说明启动方式' }).waitFor();
  await page.screenshot({ path: 'docs/screenshots/real-pi.png', fullPage: true });
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, timezoneId: 'Asia/Shanghai' });
  await mobile.goto(url); await mobile.locator('.call-row').first().waitFor();
  await mobile.screenshot({ path: 'docs/screenshots/mobile.png', fullPage: true });
  console.log('已生成桌面、失败详情、真实 Pi 和移动端截图：docs/screenshots/');
});
