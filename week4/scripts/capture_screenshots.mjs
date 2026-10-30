#!/usr/bin/env node
/** Capture actual browser rendering of the six evidence cards. */
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const options = process.argv.slice(2);
if (options.length !== 2 || options[0] !== "--run") {
  throw new Error("Usage: node scripts/capture_screenshots.mjs --run PATH");
}
const run = resolve(options[1]);
const report = join(run, "report.html");
if (!existsSync(report)) throw new Error("Run scripts/render_report.py first; report.html is missing.");
const directory = join(run, "screenshots");
mkdirSync(directory, { recursive: true });
const panels = ["memory-write", "memory-read", "memory-update", "rag-build", "rag-query", "rag-update"];
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1300, height: 1000 }, deviceScaleFactor: 1 });
  // The report is self-contained. Refuse unexpected remote requests so evidence
  // generation cannot depend on changing external assets.
  await page.route(/^https?:\/\//, route => route.abort());
  await page.goto(pathToFileURL(report).href, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  const captures = [];
  for (const [index, id] of panels.entries()) {
    const card = page.locator(`#${id}`);
    await card.waitFor({ state: "visible" });
    const box = await card.boundingBox();
    if (!box || box.width < 1000 || box.height < 200) throw new Error(`Evidence card is not fully laid out: ${id}`);
    const filename = `${String(index + 1).padStart(2, "0")}-${id}.png`;
    await card.screenshot({ path: join(directory, filename), animations: "disabled" });
    captures.push({ panel: id, file: `screenshots/${filename}`, width: Math.ceil(box.width), height: Math.ceil(box.height) });
  }
  const receipt = { captured_at: new Date().toISOString(), method: "Playwright Chromium element screenshots",
    provenance: "Actual rendering of retained execution receipts; not terminal screenshots", report, captures };
  writeFileSync(join(directory, "manifest.json"), `${JSON.stringify(receipt, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
} finally {
  await browser.close();
}
