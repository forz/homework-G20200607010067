# Pi conversation trace design

The governing assignment is `作业五/AI Agent 全栈工程师训练营-作业五.md`. The Chinese README owns the runnable instructions and manual acceptance procedure. This document describes implementation boundaries and timing semantics.

## Data flow and ownership

```mermaid
flowchart LR
  P[User prompt array] --> C[Node collector]
  C --> A[Pi JSON mode / one native session]
  A --> E[Timestamped event envelopes]
  E --> R[Shared PiTraceRecorder]
  R --> J[Validated trace v1]
  J --> S[Local HTTP trace index]
  S --> V[Chinese browser viewer]
  E --> I[Browser file import]
  I --> R
```

`public/trace.js` owns the format, conversion, validation and statistics. It is an ES module shared by Node and the browser. `lib/collector.mjs` owns subprocess lifetime, resource-disable flags, monotonic receipt timestamps, same-session continuity and failure finalization. `public/app.js` owns view state and pure-text rendering. `scripts/server.mjs` serves an explicit allowlist and a local trace index; it cannot invoke Pi or execute prompts from HTTP requests.

The project has no runtime dependency and no frontend build step. Playwright is an exact-version development dependency. This keeps the assignment runnable with Node alone, while retaining reproducible browser evidence.

## Timing and relationships

- `startedAt` and `endedAt` are timezone-aware ISO strings. A conversation bounds all its spans.
- Elapsed conversation time includes process startup, gaps between calls and user rounds. It is not a sum of potentially overlapping spans.
- One round is one user prompt. Pi's internal assistant/tool turns can produce multiple model spans in that round.
- Model spans run from assistant `message_start` to `message_end`. Tool spans correlate `tool_execution_start` and `tool_execution_end` by `toolCallId`.
- The collector anchors wall time once, then derives subsequent timestamps from `performance.now()`. Millisecond rounding can produce valid zero-duration events.
- Displayed durations measure event receipt intervals, including transport and process scheduling. Native Pi tool `durationMs`, when available, is retained separately as `nativeDurationMs`.
- Model-to-input and tool-to-model edges are causal. A tool commonly executes after its requesting model ends, so parent time containment would reject valid traces. Parent start order and same-round identity are checked instead.
- Concurrent tool spans remain independent. The overview uses multiple vertical sublanes when same-type intervals overlap; the waterfall gives each span its own row.

The time overview and row bars share the complete conversation scale even when filtered. Zero-duration inputs get a minimum clickable marker; the numeric duration remains zero. Absolute timestamps use the browser timezone and millisecond precision. Screenshots use Asia/Shanghai explicitly.

## Import and failure boundaries

The canonical JSON schema requires complete timing and textual content fields, unique span IDs, consecutive rounds with one input per round, valid status/type values, existing same-round parents and no cycles. Limits are 10 MB and 3000 spans. Unsorted imports are copied and sorted by start time. The browser installs a new trace only after full validation, retaining the previous conversation on failure.

Pi's native persisted session does not contain reliable start/end events for every call. Inferring tool duration from neighboring session entries would invent data. The supported JSONL format wraps actual JSON events with `recordedAt` and explicit capture/round boundaries. Missing final boundaries and multiple native sessions are rejected.

The collector splits stdout strictly on LF, preserving Unicode U+2028/U+2029 inside JSON text. It drains stderr without saving or exposing provider diagnostics, uses shell-free argument arrays, enforces per-round deadlines and terminates a stuck child. Interrupted open calls become cancelled spans; process failures without a started model become visible synthetic error spans. A failed final model stops subsequent prompts. A recovered tool failure remains visible and does not prevent later successful rounds.

Capture names are exclusive: existing event, trace or native-session output is preserved, rather than accidentally continuing an unrelated conversation. `Ctrl+C` is handled to finalize output where possible. An uncatchable process kill or machine crash can leave an incomplete artifact; it is not represented as a successful capture.

## Viewer and local access

The interface follows the reference structure: local session sidebar, three-lane overview, selectable call list and detail inspector. Cards expose full-conversation metrics. Filtering, grouping and searching affect only the list; exports always contain the full trace. Overview/parent navigation clears filters before selecting its target. Request sequence IDs prevent a slower prior import or fetch from replacing a later selection.

Imported titles, names, prompts and output are inserted with `textContent` or text nodes. The server supplies a restrictive same-origin CSP, `nosniff`, and no-store headers. It listens on loopback by default, accepts only GET/HEAD, and exposes only explicit frontend assets, example JSON and standard output traces. Raw event streams, native session files, arbitrary repository files and environment files are not HTTP routes. Files selected for import stay in the browser; there is no upload endpoint.

## Example provenance and limits

- `examples/demo.json`: deterministic **synthetic** three-round login-fix story. Expected totals: 48600 ms, 18 calls, 10 model calls, 8 tool calls, one failed tool, 18420 model tokens. It deliberately contains overlapping reads and idle gaps.
- `examples/real-pi.json`: actual Pi 1.5.2 / deepseek-flash capture with two prompts, one native session, three model calls and one read tool. Actual total: 4365 ms; tokens: 4907. Local absolute project paths were replaced by `<项目目录>` and the public trace ID renamed. Event times and model/tool text otherwise remain unchanged.
- `examples/real-pi.events.jsonl`: the same capture's timestamped events, with local paths and trace ID treated identically. Streaming `message_update` and unrelated intermediate events were omitted to keep the fixture compact; final message and call boundaries are retained. Parsing it reproduces the canonical trace except its explanatory `note` metadata.

The viewer is a completed-conversation inspector, not a live streaming chat UI. Provider-side inference timing, first-token latency, cost estimation, native history recovery and remote deployment are outside this assignment. Actual capture timing/token totals depend on provider behavior. Browser checks use bundled Chromium on this macOS machine; Safari, Windows and Linux were not independently exercised.
