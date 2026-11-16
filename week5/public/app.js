import { TYPES, STATUSES, duration, formatDuration, parseTrace, traceStats, MAX_FILE_BYTES } from './trace.js';

const $ = selector => document.querySelector(selector);
const colors = { input: '#32a780', model: '#9980d7', tool: '#e7a14b', error: '#dc6673', cancelled: '#9ba4b6' };
const icons = { input: '↗', model: '✧', tool: '⌘' };
const state = { trace: null, selected: null, view: 'waterfall', tab: 'summary', type: 'all', round: 'all', status: 'all', query: '' };
let noticeTimer, loadSequence = 0;
function node(tag, className = '', text = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== '') element.textContent = text;
  return element;
}
function button(text, className, action) {
  const element = node('button', className, text);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}
const clock = (iso, full = false) => new Intl.DateTimeFormat('zh-CN', {
  ...(full ? { year: 'numeric', month: '2-digit', day: '2-digit' } : {}),
  hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hourCycle: 'h23',
}).format(new Date(iso));
const seconds = ms => `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)} 秒`;
const color = span => colors[span.status === 'success' ? span.type : span.status];
function notice(message, error = false) {
  clearTimeout(noticeTimer);
  const box = $('#notification');
  box.className = `notification${error ? ' error' : ''}`;
  box.setAttribute('role', error ? 'alert' : 'status');
  box.textContent = message;
  box.hidden = false;
  noticeTimer = setTimeout(() => { box.hidden = true; }, error ? 12000 : 5000);
}
function position(span, target) {
  const total = Math.max(duration(state.trace), 1);
  const left = (Date.parse(span.startedAt) - Date.parse(state.trace.startedAt)) / total * 100;
  target.style.setProperty('--left', `${Math.min(left, 99.7)}%`);
  target.style.setProperty('--width', `${Math.min(duration(span) / total * 100, 100 - left)}%`);
  target.style.setProperty('--color', color(span));
}
function select(id, scroll = false) {
  const focusId = document.activeElement?.matches('.call-row') ? document.activeElement.id : null;
  state.selected = id;
  renderCalls();
  renderInspector();
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  for (const bar of document.querySelectorAll('.overview-bar')) {
    bar.classList.toggle('selected', bar.dataset.id === id);
    bar.setAttribute('aria-pressed', String(bar.dataset.id === id));
  }
  if (scroll) document.getElementById(`call-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function filtered() {
  return state.trace.spans.filter(span =>
    (state.type === 'all' || span.type === state.type) &&
    (state.round === 'all' || span.round === Number(state.round)) &&
    (state.status === 'all' || span.status === state.status) &&
    (!state.query || `${span.name} ${span.content} ${span.error || ''} ${JSON.stringify(span.input ?? '')}`.toLocaleLowerCase().includes(state.query)));
}
function resetFilters() {
  Object.assign(state, { type: 'all', round: 'all', status: 'all', query: '' });
  $('#search').value = '';
  $('#round-filter').value = 'all';
  $('#status-filter').value = 'all';
  syncTypeButtons();
}
function filterChanged() {
  const spans = filtered();
  if (!spans.some(span => span.id === state.selected)) state.selected = spans[0]?.id ?? null;
  select(state.selected);
}
function syncTypeButtons() {
  for (const element of document.querySelectorAll('[data-type]')) {
    element.classList.toggle('active', element.dataset.type === state.type);
    element.setAttribute('aria-pressed', String(element.dataset.type === state.type));
  }
}
function installTrace(trace, url = '') {
  state.trace = trace;
  state.selected = trace.spans.find(span => span.type === 'model')?.id || trace.spans[0].id;
  state.tab = 'summary';
  resetFilters();
  $('#trace-title').textContent = trace.title;
  document.title = `${trace.title} · Pi 轨迹工作台`;
  $('#trace-meta').replaceChildren(node('span', 'agent', `${trace.agent} Agent`), node('span', '', clock(trace.startedAt, true)), node('span', '', `会话 ${trace.id.slice(0, 12)}`));
  const demo = trace.source === 'demo';
  $('#source-badge').textContent = demo ? '示例数据 · 可交互演示' : trace.source === 'pi' ? 'Pi 真实采集' : '本地导入';
  $('#source-badge').className = `source-badge${trace.source === 'pi' ? ' real' : ''}`;
  $('#data-note').textContent = demo
    ? '当前为合成示例，包含 3 轮对话、并行读取与一次失败后的恢复。可导入 JSON / 带时间戳的 Pi JSONL，查看自己的对话。'
    : '当前为本地轨迹。调用时长按采集事件的接收时间计算，包含进程调度与传输开销；内容按纯文本展示。';
  $('#time-range').textContent = `${clock(trace.startedAt)} — ${clock(trace.endedAt)}`;
  const stats = traceStats(trace);
  const metrics = [
    ['总运行时长', (stats.duration / 1000).toFixed(2), '秒', '包含轮间等待与调用间隔', '◷'],
    ['对话轮次', stats.rounds, '轮', '每次用户输入计为一轮', '☷'],
    ['调用总数', stats.calls, '次', `${stats.models} 次模型 · ${stats.tools} 次工具`, '◈'],
    ['调用失败', stats.errors, '次', stats.cancelled ? `另有 ${stats.cancelled} 次中断` : stats.errors ? '保留失败现场与后续恢复过程' : '本次对话没有失败调用', '⚑'],
  ];
  $('#stats').replaceChildren(...metrics.map(([label, value, unit, hint, icon]) => {
    const card = node('article', 'stat');
    const heading = node('div', 'stat-label', label); heading.append(node('span', 'stat-icon', icon));
    const number = node('div', 'stat-value', String(value)); number.append(node('small', '', unit));
    card.append(heading, number, node('div', 'stat-hint', hint)); return card;
  }));
  $('#round-filter').replaceChildren(new Option('所有轮次', 'all'), ...Array.from({ length: stats.rounds }, (_, i) => new Option(`第 ${i + 1} 轮`, i + 1)));
  for (const entry of document.querySelectorAll('.session-button')) entry.classList.toggle('selected', entry.dataset.url === url);
  $('#export-button').disabled = false;
  renderOverview(); renderCalls(); renderInspector();
}
function renderOverview() {
  const root = $('#overview'); root.replaceChildren();
  const axis = node('div', 'overview-axis');
  for (let i = 0; i <= 5; i++) axis.append(node('span', '', seconds(duration(state.trace) * i / 5)));
  root.append(axis);
  for (const type of ['input', 'model', 'tool']) {
    const lane = node('div', 'overview-lane');
    const track = node('div', 'lane-track');
    const ends = [];
    for (const span of state.trace.spans.filter(span => span.type === type)) {
      let level = ends.findIndex(end => end <= Date.parse(span.startedAt));
      if (level === -1) level = ends.length;
      ends[level] = Date.parse(span.endedAt);
      const bar = button('', `overview-bar${span.id === state.selected ? ' selected' : ''}`, () => {
        resetFilters(); select(span.id, true);
      });
      bar.dataset.id = span.id;
      const label = `第 ${span.round} 轮 ${TYPES[span.type]} ${span.name}，${clock(span.startedAt)}，${formatDuration(duration(span))}，${STATUSES[span.status]}`;
      bar.setAttribute('aria-label', label); bar.title = label;
      bar.setAttribute('aria-pressed', String(span.id === state.selected));
      position(span, bar); bar.style.setProperty('--top', `${level * 13 + 5}px`);
      track.append(bar);
    }
    track.style.height = `${Math.max(ends.length * 13 + 10, 23)}px`;
    lane.append(node('span', 'lane-label', { input: '输入', model: '模型', tool: '工具' }[type]), track); root.append(lane);
  }
}
function renderCalls() {
  const spans = filtered();
  $('#result-count').textContent = `${spans.length} / ${state.trace.spans.length} 条`;
  const root = $('#calls'); root.replaceChildren();
  root.classList.toggle('list-mode', state.view === 'list');
  $('#axis').classList.toggle('hidden', state.view === 'list');
  $('#axis-heading').textContent = state.view === 'list' ? '开始时间 / 持续时长' : '相对对话开始时间';
  $('#axis').replaceChildren(...Array.from({ length: 5 }, (_, i) => node('span', '', seconds(duration(state.trace) * i / 4))));
  if (!spans.length) {
    const empty = node('div', 'empty-state'); empty.append(node('strong', '', '没有符合条件的调用'), node('div', '', '试试其他关键词，或清除筛选条件。'), button('清除筛选', 'button', () => { resetFilters(); filterChanged(); })); root.append(empty); return;
  }
  let round = 0;
  for (const span of spans) {
    if (state.view === 'rounds' && round !== span.round) {
      round = span.round;
      const header = node('div', 'round-header', `第 ${round} 轮对话`);
      header.append(node('small', '', `${state.trace.spans.filter(item => item.round === round && item.type !== 'input').length} 次调用`)); root.append(header);
    }
    const row = button('', `call-row${span.id === state.selected ? ' selected' : ''}`, () => select(span.id));
    row.id = `call-${span.id}`; row.dataset.id = span.id;
    row.style.setProperty('--color', color(span));
    row.setAttribute('aria-pressed', String(span.id === state.selected));
    row.setAttribute('aria-label', `第 ${span.round} 轮，${TYPES[span.type]}，${span.name}，开始 ${clock(span.startedAt)}，持续 ${formatDuration(duration(span))}，${STATUSES[span.status]}，${span.content.slice(0, 100)}`);
    const info = node('div', 'call-info');
    const copy = node('div', 'call-copy');
    const title = node('div', 'call-title');
    title.append(node('strong', '', span.name), node('span', 'round-badge', `轮 ${span.round}`), node('span', `status-mark ${span.status}`, { success: '✓', error: '!', cancelled: '◼' }[span.status]));
    copy.append(title, node('div', 'call-summary', span.content.replace(/\s+/g, ' ')));
    info.append(node('span', 'type-icon', icons[span.type]), copy);
    const timing = node('div', 'call-time');
    if (state.view === 'list') timing.append(node('span', 'list-duration', formatDuration(duration(span))));
    else { const bar = node('span', 'duration-bar'); position(span, bar); timing.append(bar); }
    timing.append(node('span', 'call-clock', state.view === 'list' ? clock(span.startedAt) : `${clock(span.startedAt)} · ${formatDuration(duration(span))}`));
    row.append(info, timing); root.append(row);
  }
}
function section(title) { const s = node('section', 'detail-section'); s.append(node('h3', '', title)); return s; }
function renderInspector() {
  const root = $('#inspector'); root.replaceChildren();
  const span = state.trace.spans.find(item => item.id === state.selected);
  if (!span) { root.append(node('div', 'empty-state', '选择一条调用，查看内容与计时详情。')); return; }
  const header = node('div', 'inspector-header');
  const title = node('div', 'inspector-title');
  const icon = node('span', 'type-icon', icons[span.type]); icon.style.setProperty('--color', color(span));
  const copy = node('div'); copy.append(node('strong', '', TYPES[span.type]), node('div', 'step-label', `第 ${span.round} 轮 · 第 ${state.trace.spans.indexOf(span) + 1} 条记录`));
  title.append(icon, copy); header.append(title, node('span', `badge ${span.status}`, STATUSES[span.status]));
  const tabs = node('div', 'inspector-tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '调用详情展示');
  for (const [id, label] of [['summary', '概览'], ['content', '完整内容'], ['raw', '原始数据']]) {
    const tab = button(label, state.tab === id ? 'active' : '', () => { state.tab = id; renderInspector(); document.querySelector(`[data-detail-tab="${id}"]`)?.focus({ preventScroll: true }); });
    tab.dataset.detailTab = id;
    tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(state.tab === id)); tabs.append(tab);
  }
  const body = node('div', 'detail-body');
  if (state.tab === 'summary') {
    const basics = section('调用信息');
    const grid = node('dl', 'detail-grid');
    const pair = (label, value) => { const dd = node('dd'); dd.append(typeof value === 'string' ? document.createTextNode(value) : value); grid.append(node('dt', '', label), dd); };
    pair('名称', span.name); pair('调用类型', TYPES[span.type]); pair('状态', node('span', `badge ${span.status}`, STATUSES[span.status]));
    if (span.tokens != null) pair('Token 用量', `${span.tokens.toLocaleString('zh-CN')} tokens`);
    if (span.parentId) {
      const parent = state.trace.spans.find(item => item.id === span.parentId);
      pair('父调用', button(`${parent.name} ↗`, 'parent-link', () => { resetFilters(); select(parent.id, true); }));
    }
    pair('调用编号', span.id); basics.append(grid);
    const timing = section('请求计时'); const times = node('dl', 'detail-grid');
    for (const [label, value] of [['开始时间', clock(span.startedAt, true)], ['结束时间', clock(span.endedAt, true)], ['持续时长', formatDuration(duration(span))], ['相对起点', `+ ${formatDuration(Date.parse(span.startedAt) - Date.parse(state.trace.startedAt))}`]]) times.append(node('dt', '', label), node('dd', '', value));
    timing.append(times);
    const preview = section('内容预览'); preview.append(node('pre', 'preview-content', span.content || '（无文本内容）'));
    body.append(basics, timing, preview);
    if (span.error) { const errors = section('错误信息'); errors.append(node('div', 'error-box', span.error)); body.prepend(errors); }
  } else if (state.tab === 'content') {
    if (span.input != null) { const input = section('工具输入'); input.append(node('pre', 'detail-pre', JSON.stringify(span.input, null, 2))); body.append(input); }
    const output = section(span.type === 'input' ? '用户输入' : span.type === 'tool' ? '工具输出' : '模型内容'); output.append(node('pre', 'detail-pre', span.content || '（无文本内容）')); body.append(output);
    if (span.error) { const errors = section('错误信息'); errors.append(node('div', 'error-box', span.error)); body.append(errors); }
  } else {
    const raw = section('调用原始数据');
    raw.append(button('复制 JSON', 'button', async () => {
      try { await navigator.clipboard.writeText(JSON.stringify(span, null, 2)); notice('调用 JSON 已复制。'); }
      catch { notice('浏览器无法访问剪贴板，可直接选择下方文本复制。', true); }
    }), node('pre', 'detail-pre', JSON.stringify(span, null, 2))); body.append(raw);
  }
  root.append(header, tabs, body);
}
async function load(url) {
  const sequence = ++loadSequence;
  try {
    const response = await fetch(url); if (!response.ok) throw new Error(`读取轨迹失败（HTTP ${response.status}）。`);
    const trace = parseTrace(await response.text());
    if (sequence === loadSequence) installTrace(trace, url);
  } catch (error) { if (sequence === loadSequence) notice(error.message, true); }
}
async function refresh(initial = false) {
  try {
    const response = await fetch('/api/traces'); if (!response.ok) throw new Error('无法读取对话记录。');
    const entries = await response.json();
    $('#session-count').textContent = entries.length;
    $('#sessions').replaceChildren(...entries.map(entry => {
      const item = button('', 'session-button', () => load(entry.url)); item.dataset.url = entry.url;
      const text = node('span'); text.append(node('strong', '', entry.label), node('small', '', entry.source === 'demo' ? '合成示例 · 点击开始探索' : 'Pi 采集 · 本地对话'));
      item.append(node('span', 'session-icon', '◌'), text); return item;
    }));
    if (initial) await load(entries[0].url); else notice('对话记录已刷新，点击左侧记录查看。');
  } catch (error) { notice(error.message, true); }
}
for (const element of document.querySelectorAll('[data-view]')) element.addEventListener('click', () => {
  state.view = element.dataset.view;
  for (const tab of document.querySelectorAll('[data-view]')) tab.setAttribute('aria-selected', String(tab === element));
  if (state.trace) renderCalls();
});
for (const element of document.querySelectorAll('[data-type]')) element.addEventListener('click', () => {
  state.type = element.dataset.type; syncTypeButtons(); if (state.trace) filterChanged();
});
$('#search').addEventListener('input', event => { state.query = event.target.value.trim().toLocaleLowerCase(); if (state.trace) filterChanged(); });
for (const [id, key] of [['#round-filter', 'round'], ['#status-filter', 'status']]) $(id).addEventListener('change', event => { state[key] = event.target.value; if (state.trace) filterChanged(); });
$('#refresh').addEventListener('click', () => refresh());
$('#import-button').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  const sequence = ++loadSequence;
  try {
    if (file.size > MAX_FILE_BYTES) throw new Error('文件超过 10 MB，请缩小采集范围。');
    const trace = parseTrace(await file.text());
    if (sequence === loadSequence) { installTrace(trace); notice(`已导入：${file.name}`); }
  } catch (error) { if (sequence === loadSequence) notice(`导入失败：${error.message}`, true); }
  finally { event.target.value = ''; }
});
$('#export-button').addEventListener('click', () => {
  if (!state.trace) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(state.trace, null, 2)], { type: 'application/json' }));
  const a = node('a'); a.href = url; a.download = `${state.trace.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.trace.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notice('已导出完整对话，包含当前筛选之外的全部调用。');
});
document.addEventListener('keydown', event => {
  const tab = event.target.closest('[role="tab"]');
  if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const tabs = [...tab.closest('[role="tablist"]').querySelectorAll('[role="tab"]')];
  const index = tabs.indexOf(tab);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  event.preventDefault(); tabs[next].focus(); tabs[next].click();
});
await refresh(true);
