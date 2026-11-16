# Homework 5 delivery contract

## Authority and baseline

- Governing specification: `作业五/AI Agent 全栈工程师训练营-作业五.md` and its reference image.
- The user explicitly authorized the repository-local `.agents/skills/software-delivery` on 2026-11-16. No other third-party skills or hooks are authorized.
- Target: this checkout, Node.js >=22.19, modern desktop and mobile browsers, local loopback server. No hosting or publication is requested.
- Baseline: only `public/trace.js`, `scripts/server.mjs`, and package metadata existed. `npm test` passed with **zero tests**, and the browser entry point was missing.

## Accepted behavior

The Chinese interface shows one complete Pi conversation: total elapsed wall time, number of user-prompt rounds, chronologically ordered input/model/tool spans, absolute start time, duration, content, status, and parent relationships. It follows the reference's overview lanes, central call list, and detail inspector. A deterministic synthetic fixture must be clearly identified as demonstration data. Real captures must come from Pi, not simulated model responses.

One round is one user prompt, not Pi's internal assistant/tool turn. Total elapsed time is the conversation end minus start, including idle intervals. Span durations are event receipt intervals; these are not provider-side inference timings. Tool requests are causally linked to the model that requested them, not required to nest within the model's duration. The entire conversation bounds every span. Imported files require complete, timezone-aware, nonnegative timing and valid relationships. Unfinished or malformed captures are rejected without losing the current view. Terminal model/tool failures remain visible.

The viewer starts without dependencies or credentials. Capture is a separate CLI action; the web server never executes prompts. Capture uses one native Pi session across prompts and disables extensions, skills, prompt templates, themes and MCP. Credentials stay in the user's existing Pi configuration or environment. Runtime output is ignored by Git. Raw Pi session JSONL cannot supply accurate tool duration and is deliberately unsupported; our timestamped event envelope is accepted.

## Increments and checks

| ID | Outcome and owning paths | Prerequisites / contract | Acceptance evidence |
| --- | --- | --- | --- |
| A1 | Working viewer: `public/`, `examples/demo.json`, `scripts/generate-demo.mjs` | Shared validated trace v1 in `public/trace.js` | Demo totals, ordered/overlapping spans, selection, filters, round/list modes, accessible responsive layout through HTTP and browser |
| A2 | Pi capture: `lib/`, `scripts/capture.mjs`, example prompt file | A1 trace v1 and Pi JSON event protocol | Real Pi run, same native session across prompts, failed/aborted process handling, parser and collector boundary tests |
| A3 | Reproducible handoff: `tests/`, browser/screenshot scripts, `readme.md`, `docs/` | Integrated A1/A2 | Node tests, browser flows, invalid import, export roundtrip, desktop/mobile screenshots, documented manual expected values |

## Completion record

All three increments are complete on the local working-tree snapshot identified by `docs/verified-snapshot.sha256`. No commit, publication, persistent skill configuration change, or third-party hook execution was performed. The original assignment and repository-local skill files were preserved. README is Chinese to match the requested manual and the product language; engineering records are English.

| Criterion | Actual evidence | Result |
| --- | --- | --- |
| A1 required metrics and correct time order | `npm test`: independent expected totals of 48600 ms, 3 rounds, 18 calls, 10 models, 8 tools, one failure; tests also assert overlap, sorting and actual receipt intervals | Passed |
| A1 usable Chinese reference-aligned UI | `npm run test:browser`: HTTP-loaded page, overview selection, detail tabs, causal parent navigation, combined filters, empty state, round/list views, timestamp/duration visibility | Passed |
| A1 import/export and responsive behavior | Browser checks cover invalid import preservation, XSS text handling, full export roundtrip, real timestamped JSONL import, keyboard focus/tab navigation, 390/768/1024px overflow checks | Passed |
| A2 real Pi integration | Pi 1.5.2 / deepseek-flash, `examples/prompts.json`; original CLI capture: 4365 ms, 2 rounds, 3 models, 1 read, 0 failures, 4907 tokens. Sanitized canonical/event fixtures are delivered and their equivalence is tested | Passed |
| A2 final collector snapshot with real provider | A second actual `captureConversation` run on the final source reused one native session across the same two prompts: 4620 ms, 3 models, 1 read, 0 failures, 4823 tokens. Local evidence retained under ignored `.runtime/pi-final/` | Passed |
| A2 meaningful failures | Process transport tests cover missing executable, malformed events, crash during a model, timeout, existing native-session protection, same-session context and disabled resources. Parser tests cover incomplete streams, cycles, invalid times, missing input, oversized payloads and invalid statuses | Passed |
| A3 executable checks | `npm test`: **31 passed, 0 failed**. `npm run test:browser`: passed with no browser page errors. Both run without model credentials; external model use is isolated to explicit capture commands | Passed |
| A3 screenshot artifacts | `npm run screenshots`: desktop, failed call detail, real Pi, mobile PNGs in `docs/screenshots/`; representative desktop/mobile images visually inspected | Passed |
| A3 handoff and explanation | `readme.md`: dependency/start/capture instructions, timing contract, 16 manual checks with expected results and optional boundaries. `docs/design.md`: module ownership, data flow, provenance, tradeoffs and limits | Complete |

Environment: macOS, Node.js v24.18.0, npm 12.2.2, Playwright 1.58.2 with local bundled Chromium. Dependency metadata was verified against the npm registry before installation; install used `--ignore-scripts`. Only the user-authorized repository-local software-delivery and OpenAI's official Sites local workflow were used.

Review is self-review; no independent review is required or claimed. Real artifacts were checked for credential patterns and local absolute user paths before delivery. The in-app browser host was unavailable, so browser evidence comes from the project's Playwright flow, not a visible embedded browser handoff. Other browser engines and operating systems remain unverified. Event receipt intervals are not provider-side timings, and arbitrary native Pi history import is deliberately unsupported. These limits do not leave a required local assignment gate pending. The next action is the user's manual acceptance using M01–M16 in `readme.md`.
