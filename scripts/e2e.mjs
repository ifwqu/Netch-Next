#!/usr/bin/env node
/* Netch Next — UI 端到端冒烟测试（无依赖：Node 22+ 内置 WebSocket + Edge/Chrome DevTools Protocol）
 *
 * 用法：
 *   python -m http.server 8765 --bind 127.0.0.1 --directory ui      # 先起静态预览服务
 *   node scripts/e2e.mjs [--url=http://127.0.0.1:8765/index.html] [--out=../shots/e2e] [--edge=<msedge.exe>] [--shots=0]
 *
 * 覆盖：启动外壳 / Dock 路由 / 主题切换与持久化 / 空默认状态（无节点、无场景、无假日志、无假下载）
 *       / 浏览器预览不伪造测速、NAT、自检与连接 / 节点导入预览、去重、搜索、分组、排序、删除
 *       / 订阅：Base64 订阅内容自动解码、地区码识别、订阅地址在预览中诚实拒绝、Clash YAML 明确提示
 *       / 延迟语义：未测显示「未测」、超时显示「超时」、hysteria2 / tuic 显示「不适用（UDP）」且不发起 TCP 测速
 *       / 场景：只代理指定进程（进程名录入、路径取文件名、去重、必填校验、徽章展示、多模式叠加、编辑、复制、固定、删除）
 *       / 总览启停、遥测、演示引擎声明 / 模式筛选与开关 / 连接页运行态声明 / 日志级别、搜索高亮、复制、清空
 *       / 设置（分区滚动联动、主题、强调色、动效、开关、语言、端口钳制、NAT、持久化、向导）
 *       / 关于 / 命令面板（搜索、键盘、覆盖层互斥）/ 首次向导（三步流程 + 指定进程 + 回退全局进程）
 *       / 旧演示数据升级清理 / 深链参数 / 控制台错误
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] ?? '1'] : [a, '1'];
}));
const BASE = argv.url || 'http://127.0.0.1:8765/index.html';
const OUT = path.resolve(ROOT, argv.out || '../shots/e2e');
const PORT = Number(argv.port || 9333);
const EDGE = argv.edge || process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PROFILE = path.join(OUT, 'profile');
const SHOTS = argv.shots !== '0';

mkdirSync(OUT, { recursive: true });
rmSync(PROFILE, { recursive: true, force: true });

/* ====================================================================== CDP */
const child = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-background-networking', '--disable-sync', '--disable-component-update', '--mute-audio',
  '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROFILE, '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' });

async function waitDevtools() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch { /* not up yet */ }
    await sleep(150);
  }
  throw new Error('Edge DevTools 端口未就绪');
}

const target = await waitDevtools();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP WebSocket 连接失败')); });

let seq = 0;
const pending = new Map();
const consoleErrors = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`)); else resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    consoleErrors.push('EXCEPTION: ' + ((d.exception && d.exception.description) || d.text || 'unknown'));
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    consoleErrors.push('console.error: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    consoleErrors.push('log: ' + msg.params.entry.text + ' ' + (msg.params.entry.url || ''));
  }
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

await send('Runtime.enable');
await send('Page.enable');
await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

/* In-page helpers, re-injected on every navigation. */
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
  const t = {};
  const one = (s, r) => (typeof s === 'string' ? (r || document).querySelector(s) : s);
  const norm = (s) => String(s == null ? '' : s).replace(/\\s+/g, ' ').trim();
  t.q = (s) => document.querySelector(s);
  t.qa = (s) => Array.from(document.querySelectorAll(s));
  t.text = (s) => { const e = one(s); return e ? norm(e.textContent) : null; };
  t.texts = (s) => t.qa(s).map((e) => norm(e.textContent));
  t.count = (s) => document.querySelectorAll(s).length;
  t.click = (s) => { const e = one(s); if (!e) throw new Error('click: not found -> ' + s); e.click(); return true; };
  t.clickAll = (s, i = 0) => { const l = t.qa(s); const e = l[i]; if (!e) throw new Error('clickAll: not found -> ' + s + '[' + i + ']'); e.click(); return l.length; };
  t.set = (s, v) => { const e = one(s); if (!e) throw new Error('set: not found -> ' + s); const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); return e.value; };
  t.change = (s, v) => { const e = one(s); if (!e) throw new Error('change: not found -> ' + s); if (v !== undefined) { const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : e instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, v); } e.dispatchEvent(new Event('change', { bubbles: true })); return e.value; };
  t.check = (s, v) => { const e = one(s); if (!e) throw new Error('check: not found -> ' + s); if (e.checked !== v) e.click(); return e.checked; };
  t.val = (s) => { const e = one(s); return e ? e.value : null; };
  t.checked = (s) => { const e = one(s); return e ? e.checked : null; };
  t.key = (target, init) => { const el = target === 'document' ? document : one(target); if (!el) throw new Error('key: target not found -> ' + target); el.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, init))); return true; };
  t.mousedown = (s) => { const e = one(s); if (!e) throw new Error('mousedown: not found -> ' + s); e.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; };
  t.toasts = () => t.texts('.toast');
  t.lastToast = () => { const a = t.qa('.toast'); return a.length ? norm(a[a.length - 1].textContent) : ''; };
  t.overlays = () => ({ modal: t.count('.overlay .modal'), drawer: t.count('.drawer-wrap .drawer'), palette: t.count('.palette-wrap .palette'), wizard: t.count('.overlay .wiz-steps') });
  t.waitFor = (fnOrExpr, timeout = 5000) => new Promise((res, rej) => {
    const f = typeof fnOrExpr === 'function' ? fnOrExpr : new Function('return (' + fnOrExpr + ')');
    const t0 = performance.now();
    const tick = () => { let v; try { v = f(); } catch (e) { v = false; } if (v) return res(v); if (performance.now() - t0 > timeout) return rej(new Error('waitFor 超时: ' + String(fnOrExpr).slice(0, 180))); setTimeout(tick, 40); };
    tick();
  });
  t.ready = () => !!(window.__t && window.__rerender && document.querySelector('#stage .page') && document.querySelectorAll('#dock .dock-item[data-route]').length >= 9);
  window.__t = t;
})();`,
});

async function js(expr, tries = 1) {
  for (let i = 0; ; i++) {
    try {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error('页面异常: ' + ((d.exception && d.exception.description) || d.text || 'unknown'));
      }
      return r.result.value;
    } catch (e) {
      if (tries > 1 && i < tries - 1 && /context was destroyed|Cannot find context|Inspected target navigated|Target closed/i.test(e.message)) { await sleep(160); continue; }
      throw e;
    }
  }
}
const waitFor = (expr, timeout = 5000) => js(`__t.waitFor(${JSON.stringify(expr)}, ${timeout})`, 4);
async function waitUntil(fn, timeout = 6000, step = 80) {
  const t0 = Date.now();
  let lastErr;
  while (Date.now() - t0 < timeout) {
    try { if (await fn()) return true; } catch (e) { lastErr = e; }
    await sleep(step);
  }
  throw new Error('waitUntil 超时' + (lastErr ? '：' + lastErr.message : ''));
}

async function navigate(url) {
  await send('Page.navigate', { url });
  await sleep(120);
  await waitFor('__t.ready()', 9000);
  await sleep(120);
}
async function reset(query = '') {
  try { await js('localStorage.clear()'); } catch { await navigate(BASE); await js('localStorage.clear()'); }
  await navigate(BASE + query);
}
const CRUMB = { overview: 'OVERVIEW', scenes: 'SCENES', nodes: 'NODES', modes: 'MODES', connections: 'CONNECTIONS', logs: 'LOGS', downloads: 'DOWNLOADS', settings: 'SETTINGS', about: 'ABOUT' };
async function go(route) {
  await js(`location.hash = '#/${route}'`);
  await waitFor(`(document.querySelector('.tb-crumb') || {}).textContent.includes('${CRUMB[route]}')`, 4000);
  await sleep(90);
}
async function shot(name) {
  if (!SHOTS) return;
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
}

/* ================================================================== asserts */
const results = [];
let failed = 0;
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function eq(actual, expected, label) {
  const a = actual !== null && typeof actual === 'object' ? JSON.stringify(actual) : actual;
  const b = expected !== null && typeof expected === 'object' ? JSON.stringify(expected) : expected;
  if (a !== b) throw new Error(`${label || 'eq'}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function includes(hay, needle, label) {
  if (!String(hay == null ? '' : hay).includes(needle)) throw new Error(`${label || 'includes'}: ${JSON.stringify(String(hay).slice(0, 140))} 不包含 ${JSON.stringify(needle)}`);
}
async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`  \x1b[32m✓\x1b[0m ${name} \x1b[90m(${Date.now() - t0}ms)\x1b[0m`);
  } catch (e) {
    failed++;
    results.push({ name, ok: false, ms: Date.now() - t0, error: e.message });
    console.log('  [31m✗ ' + name + ' [0m \n      ' + String(e.message).split('\n').join('\n      '));
  }
}
function section(title) { console.log(`\n\x1b[1m${title}\x1b[0m`); }

/* ==================================================================== helpers */
const state = () => js(`import('/js/store.js').then((m) => m.store.state)`);
async function toastHas(text, timeout = 3500) {
  try {
    await waitUntil(() => js(`__t.toasts().some((x) => x.includes(${JSON.stringify(text)}))`), timeout, 60);
  } catch {
    const cur = await js('__t.toasts()');
    throw new Error(`未出现包含「${text}」的 toast；当前 toast：${JSON.stringify(cur)}`);
  }
}
const sleepMs = (ms) => sleep(ms);
async function reload(query = '') {
  await navigate(BASE + query);
}
const NODES = [
  { id: 'n1', name: 'Alpha · 东京', protocol: 'vless', address: 'alpha.example.com', port: 443, group: '导入节点', cc: 'JP', latency: 42, udp: true, transport: 'tcp', tls: true },
  { id: 'n2', name: 'Beta · 新加坡', protocol: 'trojan', address: 'beta.example.com', port: 443, group: '导入节点', cc: 'SG', latency: 88, udp: false, transport: 'ws', tls: true },
  { id: 'n3', name: 'Gamma · 洛杉矶', protocol: 'hysteria2', address: 'gamma.example.com', port: 8443, group: '备用', cc: 'US', latency: null, udp: true, transport: 'quic', tls: true },
];
const SCENES = [
  { id: 'sc-a', name: '只代理游戏', icon: 'zap', nodeId: 'n1', modeIds: ['process/Custom'], processes: ['TslGame.exe', 'game.exe'], hotkey: 'Ctrl+Alt+1', pinned: true, lastUsed: '从未使用' },
  { id: 'sc-b', name: '全局进程场景', icon: 'shield', nodeId: 'n2', modeIds: ['process/Global'], processes: [], hotkey: '', pinned: false, lastUsed: '从未使用' },
];
async function seedState(partial = {}) {
  const data = { nodes: partial.nodes || [], scenes: partial.scenes || [], settings: partial.settings || {}, logs: [] };
  await navigate(BASE);
  await js(`localStorage.setItem('netch-next-state', ${JSON.stringify(JSON.stringify(data))})`);
  await navigate(BASE + (partial.query || ''));
}
const cardAct = (name, act) => js(`(() => { const c = __t.qa('.scene-card').find((x) => x.querySelector('.sc-name').textContent === ${JSON.stringify(name)}); if (!c) throw new Error('scene card not found: ' + ${JSON.stringify(name)}); c.querySelector('[data-act="${act}"]').click(); return true; })()`);
const rowAct = (name, act) => js(`(() => { const r = __t.qa('tr[data-node]').find((x) => x.querySelector('.n-name').textContent === ${JSON.stringify(name)}); if (!r) throw new Error('node row not found: ' + ${JSON.stringify(name)}); r.querySelector('[data-act="${act}"]').click(); return true; })()`);
const LINKS = [
  'vless://11111111-2222-3333-4444-555555555555@alpha.example.com:443?security=tls#Alpha · 东京',
  'trojan://pass@beta.example.com:443#Beta · 新加坡',
  'hysteria2://pass@gamma.example.com:8443#Gamma · 洛杉矶',
  'not-a-valid-share-link',
].join('\n');
/* Real-subscription shaped fixture (all credentials are placeholders). */
const SUB_TEXT = [
  'vless://00000000-1111-2222-3333-444444444444@us.example.org:443?encryption=none&security=reality&sni=www.microsoft.com&fp=chrome&type=tcp&flow=xtls-rprx-vision#US%20NODE%20A',
  'vless://00000000-1111-2222-3333-444444444444@cf.example.com:443?encryption=none&security=tls&type=xhttp&host=cf.example.com&path=%2Fdemo&mode=auto#US%20NODE%20B',
  'hysteria2://placeholder-pw@us.example.org:20000/?sni=www.microsoft.com&mport=20000-40000#US%20HY2%20NODE',
  'trojan://placeholder-pw@sg.example.net:443?sni=www.microsoft.com#SG%20Trojan',
].join('\n');
const SUB_B64 = Buffer.from(SUB_TEXT, 'utf8').toString('base64');
const rowLat = (name) => js(`(() => { const r = __t.qa('tr[data-node]').find((x) => x.querySelector('.n-name').textContent === ${JSON.stringify(name)}); if (!r) throw new Error('node row not found: ' + ${JSON.stringify(name)}); return r.querySelector('.lat').textContent.replace(/\\s+/g, ' ').trim(); })()`);

/* ==================================================================== tests */
const started = Date.now();

try {
  /* ---------------------------------------------------------------- 外壳 */
  section('外壳 · Dock / 顶栏 / 路由 / 主题');
  await reset();
  await test('启动：9 个 Dock 路由、默认总览、顶栏待机、默认深色', async () => {
    eq(await js('__t.count("#dock .dock-item[data-route]")'), 9, 'dock 路由数');
    eq(await js('__t.texts("#dock .dock-item[data-route] .dock-lbl")'), ['总览', '场景', '节点', '模式', '连接', '日志', '下载', '设置', '关于'], 'dock 标签');
    eq(await js('__t.text(".tb-title")'), '总览', '顶栏标题');
    eq(await js('__t.text(".page-head h1")'), '总览', '页面标题');
    includes(await js('__t.text("#tbStatus")'), '待机', '顶栏状态');
    eq(await js('__t.q(".dock-item.active").dataset.route'), 'overview', '激活 Dock');
    eq(await js('document.documentElement.dataset.theme'), 'dark', '默认主题');
    eq(await js('__t.count("link[rel=\\"icon\\"]")'), 1, 'favicon link');
  });

  await test('Dock 逐页导航：9 个路由的 hash、顶栏、面包屑、激活态与内容', async () => {
    const expect = { overview: ['总览', '总览'], scenes: ['场景', '场景'], nodes: ['节点', '节点'], modes: ['模式', '模式'], connections: ['连接', '连接'], logs: ['日志', '日志'], downloads: ['下载', '下载与更新'], settings: ['设置', '设置'], about: ['关于', '关于'] };
    for (const [route, [title, h1Title]] of Object.entries(expect)) {
      await js(`__t.click('#dock .dock-item[data-route="${route}"]')`);
      await waitFor(`location.hash === '#/${route}' && __t.text('.tb-title') === '${title}'`, 3000);
      await sleep(60);
      eq(await js('__t.q(".dock-item.active").dataset.route'), route, `${route} 激活态`);
      eq(await js('__t.text(".tb-crumb")').then((x) => x.replace(/\s+/g, ' ')), `NETCH / ${CRUMB[route]}`, `${route} 面包屑`);
      const h1 = await js(route === 'about' ? '__t.text(".about-hero h1")' : '__t.text(".page-head h1")');
      includes(h1, route === 'about' ? 'Netch Next' : h1Title, `${route} h1`);
      assert(await js('__t.count("#stage .page > *") >= 2'), `${route} 页面内容为空`);
    }
    await go('overview');
  });

  await test('主题切换：Dock 与顶栏按钮互相同步（深 ↔ 浅）', async () => {
    await js('__t.click("#dockTheme")');
    await sleep(140);
    eq(await js('document.documentElement.dataset.theme'), 'light', '切到浅色');
    await js('__t.click("#tbTheme")');
    await sleep(140);
    eq(await js('document.documentElement.dataset.theme'), 'dark', '切回深色');
  });

  await test('主题持久化：切换后等待保存并重载，主题保持', async () => {
    await go('settings');
    await js('__t.click("[data-theme-set=\\"light\\"]")');
    await sleep(140);
    eq(await js('document.documentElement.dataset.theme'), 'light', '浅色生效');
    await sleep(700);
    await navigate(BASE);
    eq(await js('document.documentElement.dataset.theme'), 'light', '重载后仍为浅色');
    await go('settings');
    await js('__t.click("[data-theme-set=\\"dark\\"]")');
    await sleep(700);
    eq(await js('document.documentElement.dataset.theme'), 'dark', '恢复深色');
  });

  await test('品牌图标与 FlClash 系统蓝配色：Dock / 关于页显示像素小鸡图标，中性灰令牌随主题与强调色切换', async () => {
    const logo = await js(`(() => { const img = __t.q('.dock-logo img'); return img ? { src: img.getAttribute('src'), ok: img.complete && img.naturalWidth > 0, w: img.naturalWidth } : null; })()`);
    assert(logo && logo.src === 'logo.png' && logo.ok, 'Dock 品牌图标未加载: ' + JSON.stringify(logo));
    const tok = (name) => js(`getComputedStyle(document.documentElement).getPropertyValue('${name}').trim()`);
    eq((await tok('--volt')).toUpperCase(), '#3B82F6', '深色主色 = 星蓝');
    eq((await tok('--accent-text')).toUpperCase(), '#7AB8FF', '深色强调文字');
    eq((await tok('--ok')).toUpperCase(), '#34C759', '成功色取系统绿');
    eq((await tok('--bg')).toUpperCase(), '#0D1117', '墨夜底色');
    await js('__t.click("#dockTheme")');
    await sleep(170);
    eq((await tok('--volt')).toUpperCase(), '#2563EB', '浅色主色');
    eq((await tok('--bg')).toUpperCase(), '#F5F7FA', '雪白底色');
    eq((await tok('--accent-text')).toUpperCase(), '#1D4ED8', '浅色强调文字');
    await js('__t.click("#dockTheme")');
    await sleep(170);
    await js('__t.click("[data-accent-set=\\"cyan\\"]")');
    await sleep(170);
    eq((await tok('--volt')).toUpperCase(), '#06B6D4', '青色预设');
    await js('__t.click("[data-accent-set=\\"volt\\"]")');
    await sleep(170);
    eq((await tok('--volt')).toUpperCase(), '#3B82F6', '恢复星蓝');
    await go('about');
    const about = await js(`(() => { const img = __t.q('.about-logo img'); return img ? { src: img.getAttribute('src'), ok: img.complete && img.naturalWidth > 0 } : null; })()`);
    assert(about && about.src === 'logo.png' && about.ok, '关于页 Logo 未加载: ' + JSON.stringify(about));
    includes(await js('__t.text("#stage")'), '配色参考 FlClash', '设计语言说明引用 FlClash');
    includes(await js('__t.text("#stage")'), '#3B82F6', '色板展示星蓝');
  });

  await test('窗口控制按钮与命令入口存在', async () => {
    eq(await js('__t.count(".win-ctrls .win-btn")'), 3, '窗口按钮数');
    eq(await js('__t.count("#cmdBtn")'), 1, '命令面板按钮');
    includes(await js('__t.text("#cmdBtn")'), 'Ctrl K', '快捷键提示');
  });

  /* ---------------------------------------------------------------- 空状态 */
  section('空默认状态 · 无任何演示数据');
  await reset();
  await test('首次启动：无节点、无场景、日志仅 1 条真实启动记录', async () => {
    const s = await state();
    eq(s.nodes.length, 0, '节点数');
    eq(s.scenes.length, 0, '场景数');
    eq(s.logs.length, 1, '日志条数');
    includes(s.logs[0].msg, 'Netch Next 0.4.15 已启动', '启动日志');
    eq(s.modes.length, 10, '内置模式数');
    eq(s.modes.filter((m) => m.id === 'process/Custom').length, 1, '指定进程模式');
    eq(s.modes.filter((m) => m.id === 'process/Global').length, 1, '全局进程模式');
  });

  await test('总览空状态：未创建场景、电源键禁用、无连接无假日志', async () => {
    eq(await js('__t.text(".hero-name")'), '尚未创建场景', 'hero 名称');
    eq(await js('__t.q(".power-btn").disabled'), true, 'Pulse Core 电源键禁用');
    eq(await js('__t.q(".hero-cta [data-act=\\"power\\"]").disabled'), true, '启动按钮禁用');
    eq(await js('__t.q(".hero-cta [data-act=\\"retest\\"]").disabled'), true, '重测按钮禁用');
    includes(await js('__t.text(".hero-node")'), '还没有节点', 'hero 节点提示');
    eq(await js('__t.count(".scene-tile")'), 0, '场景速启卡数');
    includes(await js('__t.text(".mini-conn tbody")'), '加速未开始', '实时连接占位');
    eq(await js('__t.count(".mini-log .log-line")'), 1, '最近日志行数');
    includes(await js('__t.text(".mini-log .log-line")'), '已启动', '最近日志内容');
    eq(await js('__t.count(".hero-modes .badge")'), 0, '无模式徽章');
    eq(await js('__t.text("[data-live=\\"lat\\"]")'), '—', '延迟为 —');
  });

  await test('总览空状态：hero 提供「新建场景」入口并保留禁用启动按钮', async () => {
    const label = await js('(() => { const a = document.querySelector(".hero-cta a[data-nav=\\"scenes\\"]"); return a ? a.textContent.replace(/\\s+/g, " ").trim() : null; })()');
    includes(label || '', '新建场景', 'hero 新建场景入口');
    eq(await js('__t.count(".hero-cta [data-act=\\"power\\"]")'), 1, '保留禁用启动按钮');
    eq(await js('__t.q(".hero-cta [data-act=\\"power\\"]").disabled'), true, '启动按钮仍禁用');
    await js('document.querySelector(".hero-cta a[data-nav=\\"scenes\\"]").click()');
    await waitFor('location.hash === "#/scenes"', 2500);
    includes(await js('__t.text(".page-head h1")'), '场景', '跳转到场景页');
    await go('overview');
  });

  await test('总览运行环境卡片：5 行自检完整收在卡片内，不溢出到场景速启（1440 与 1080 宽度）', async () => {
    const measure = () => js(`(() => {
      const card = __t.q('.health'); const rows = __t.qa('.health-row'); const list = __t.q('.health-list');
      const strip = __t.q('.strip-head'); const telem = __t.q('.telem');
      const cr = card.getBoundingClientRect(); const last = rows[rows.length - 1].getBoundingClientRect(); const sr = strip.getBoundingClientRect();
      return { rows: rows.length, cardBottom: cr.bottom, lastBottom: last.bottom, stripTop: sr.top, listScroll: list.scrollHeight, listClient: list.clientHeight, telemH: telem.getBoundingClientRect().height, cardH: cr.height };
    })()`);
    for (const [w, h] of [[1440, 900], [1080, 720]]) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await sleep(180);
      const m = await measure();
      eq(m.rows, 5, `${w}px 自检行数`);
      assert(m.lastBottom <= m.cardBottom + 0.5, `${w}px 最后一行溢出卡片：行底 ${m.lastBottom.toFixed(1)} > 卡片底 ${m.cardBottom.toFixed(1)}`);
      assert(m.cardBottom <= m.stripTop + 0.5, `${w}px 运行环境卡片压到场景速启：${m.cardBottom.toFixed(1)} > ${m.stripTop.toFixed(1)}`);
      assert(m.listScroll <= m.listClient + 1, `${w}px 自检列表被裁剪：${m.listScroll} > ${m.listClient}`);
      assert(m.telemH >= 120, `${w}px 遥测卡过矮：${m.telemH.toFixed(1)}`);
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(150);
  });

  await test('节点页空状态：KPI 全 0、表格空态、全部测速禁用', async () => {
    await go('nodes');
    eq(await js('__t.texts(".kpi .kv")'), ['0个', '0个', '0个', '0ms'], 'KPI');
    includes(await js('__t.text("tr td .empty")'), '还没有节点', '空态标题');
    eq(await js('__t.count("[data-act=\\"import-empty\\"]")'), 1, '空态导入按钮');
    eq(await js('__t.q("[data-act=\\"ping-all\\"]").disabled'), true, '全部测速禁用');
    eq(await js('__t.count("tr[data-node]")'), 0, '节点行数');
    includes(await js('__t.text(".nodes-foot")'), '节点全部来自你导入的分享链接', '页脚说明');
  });

  await test('场景页空状态：无场景卡、显示新建引导', async () => {
    await go('scenes');
    eq(await js('__t.count(".scene-card")'), 0, '场景卡数');
    eq(await js('__t.count(".scene-new-card")'), 1, '新建卡');
    includes(await js('__t.text("#stage .empty")'), '还没有场景', '空态');
    eq(await js('__t.texts(".chip-row .chip .count")'), ['0', '0'], '筛选计数');
  });

  await test('连接页空状态：待机雷达 + 引导先去创建场景', async () => {
    await go('connections');
    includes(await js('__t.text(".page-head .page-actions .badge")'), '待机', '状态徽章');
    includes(await js('__t.text(".conn-empty")'), '加速未开始', '空态');
    eq(await js('__t.count("[data-act=\\"go-scenes\\"]")'), 1, '去创建场景按钮');
    eq(await js('__t.count("[data-act=\\"start-first\\"]")'), 0, '无场景时不显示启动按钮');
    await js('__t.click("[data-act=\\"go-scenes\\"]")');
    await waitFor('location.hash === "#/scenes"', 2500);
  });

  await test('模式页：10 个内置预设，无伪造的规则条数', async () => {
    await go('modes');
    eq(await js('__t.count(".mode-card")'), 10, '模式卡数');
    eq(await js('__t.texts(".kpi .kv")'), ['4/ 4 启用', '2/ 2 启用', '1/ 1 启用', '2/ 3 启用'], '类型计数');
    const custom = await js(`__t.text('.mode-card[data-mode="process/Custom"]')`);
    includes(custom, '指定进程', '指定进程模式');
    includes(custom, '内置预设', '模式脚注');
    assert(!(await js(`__t.text('.mode-card[data-mode="process/Custom"] .mode-foot')`)).includes('规则'), '不应出现规则条数');
  });

  await test('运行环境自检：浏览器预览全部如实报告「未检测」', async () => {
    const s = await state();
    eq(s.env.checks.length, 12, '自检项数');
    assert(s.env.checks.every((c) => c.ok === false && c.detail === '未检测（浏览器预览）'), '所有自检项应为未检测');
    eq(s.app.platform, '浏览器预览（无 Tauri 后端）', '平台标识');
    eq(s.app.version, '0.4.15', '版本');
  });

  await test('下载页：组件状态取自环境自检，无假下载/假进度', async () => {
    await go('downloads');
    includes(await js('__t.text(".dl-empty")'), '尚未接入在线下载与更新', '空态');
    includes(await js('__t.text(".dl-empty")'), '不伪造版本号与下载进度', '诚实声明');
    eq(await js('__t.count(".dl-plan-row")'), 9, '组件数');
    eq(await js('__t.texts(".dl-plan-row .badge")'), ['未检测', '未检测', '未检测', '未检测', '未检测', '未检测', '未检测', '未检测', '未检测'], '浏览器预览下 9 项组件均如实显示未检测');
    includes(await js('__t.text(".dl-card .card-hint")'), '已就绪 0 项', '就绪计数为 0');
    eq(await js('__t.count("#stage [data-act]")'), 0, '下载页无任何操作按钮');
    eq(await js('__t.count(".dl-progress")'), 0, '无进度条');
  });

  /* ---------------------------------------------------------------- 节点 */
  section('节点 · 导入 / 搜索 / 分组 / 排序 / 测速拒绝 / 删除');
  await reset();
  await go('nodes');
  await test('导入弹窗：无示例按钮、空输入时解析与导入按钮均禁用', async () => {
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count(".overlay .modal") === 1', 2000);
    eq(await js('__t.count("[data-act=\\"sample\\"]")'), 0, '不应有填入示例按钮');
    eq(await js('__t.val("#imp-text")'), '', '文本框为空');
    includes(await js('__t.text(".modal")'), 'Base64 订阅', '支持范围说明');
    includes(await js('__t.text(".modal")'), '订阅地址', '支持订阅地址说明');
    includes(await js('__t.text(".modal")'), '粘贴后自动解析', '自动解析提示');
    eq(await js('__t.q("[data-act=\\"parse\\"]").disabled'), true, '空输入时解析按钮禁用');
    eq(await js('__t.q("[data-act=\\"confirm\\"]").disabled'), true, '空输入时确认按钮禁用');
  });

  await test('解析预览：3 条有效 + 1 条无效 → 可导入 3、忽略 1', async () => {
    await js(`__t.set('#imp-text', ${JSON.stringify(LINKS)})`);
    await js('__t.click("[data-act=\\"parse\\"]")');
    await waitFor('__t.count("#imp-preview .ip-row") === 3', 3000);
    includes(await js('__t.text("#imp-preview")'), '可导入 3', '可导入数');
    includes(await js('__t.text("#imp-preview")'), '忽略 1', '忽略数');
    eq(await js('__t.q("[data-act=\\"confirm\\"]").disabled'), false, '确认按钮可用');
    eq(await js('__t.texts("#imp-preview .ip-row .proto")'), ['vless', 'trojan', 'hysteria2'], '解析协议');
  });

  await test('确认导入：节点入表、KPI 更新、弹窗关闭、日志记录', async () => {
    await js('__t.click("[data-act=\\"confirm\\"]")');
    await waitFor('__t.count("tr[data-node]") === 3 && __t.count(".overlay") === 0', 4000);
    eq(await js('__t.texts(".kpi .kv")'), ['3个', '0个', '3个', '0ms'], 'KPI');
    await toastHas('已导入 3 个节点');
    const s = await state();
    eq(s.nodes.map((n) => n.name), ['Alpha · 东京', 'Beta · 新加坡', 'Gamma · 洛杉矶'], '节点顺序（新导入在前，批次内保持链接顺序）');
    assert(s.nodes.every((n) => n.latency == null && n.demo === false), '导入节点不伪造延迟');
    assert(s.logs.some((l) => l.source === 'import' && l.msg.includes('新增 3 个节点')), '导入日志');
  });

  await test('重复导入去重：同链接再次导入新增 0，并补全旧节点的原始链接', async () => {
    /* simulate nodes imported before 0.4.3: they have no original share link saved */
    await js(`import('/js/store.js').then((m) => { m.store.state.nodes.forEach((n) => { delete n.raw; }); })`);
    eq((await state()).nodes.every((n) => !n.raw), true, '旧节点无原始链接');
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count("#imp-text") === 1', 2000);
    await js(`__t.set('#imp-text', ${JSON.stringify(LINKS)})`);
    await js('__t.click("[data-act=\\"parse\\"]")');
    await waitFor('__t.count("#imp-preview .ip-row") === 3', 3000);
    await js('__t.click("[data-act=\\"confirm\\"]")');
    await waitFor('__t.count(".overlay") === 0', 3000);
    await toastHas('已导入 0 个节点');
    const after = await state();
    eq(after.nodes.length, 3, '节点数不变');
    assert(after.nodes.every((n) => typeof n.raw === 'string' && n.raw.includes('://')), '旧节点原始链接已补全');
    assert(after.logs.some((l) => l.msg.includes('补全 3 个旧节点的原始链接')), '日志说明补全数量');
  });

  await test('搜索与分组筛选：关键词过滤、清空恢复', async () => {
    await js('__t.set("#nodes-search", "Alpha")');
    await waitFor('__t.count("tr[data-node]") === 1', 2000);
    includes(await js('__t.text("tr[data-node] .n-name")'), 'Alpha', '搜索结果');
    await js('__t.set("#nodes-search", "zzz-no-match")');
    await waitFor('__t.count("tr[data-node]") === 0', 2000);
    includes(await js('__t.text("tr td .empty")'), '没有匹配的节点', '无匹配空态');
    await js('__t.set("#nodes-search", "")');
    await waitFor('__t.count("tr[data-node]") === 3', 2000);
    eq(await js('__t.texts("[data-group]")'), ['全部', '导入节点'], '分组 chip');
    await js('__t.click("[data-group=\\"导入节点\\"]")');
    await sleep(80);
    eq(await js('__t.count("tr[data-node]")'), 3, '导入节点分组行数');
  });

  await test('排序：按名称升序 / 按延迟', async () => {
    await js('__t.click("[data-sort=\\"name\\"]")');
    await sleep(90);
    eq(await js('__t.texts("tr[data-node] .n-name")'), ['Alpha · 东京', 'Beta · 新加坡', 'Gamma · 洛杉矶'], '名称排序');
    await js('__t.click("[data-sort=\\"lat-asc\\"]")');
    await sleep(90);
    eq(await js('__t.count("tr[data-node]")'), 3, '延迟排序行数');
    await js('__t.click("[data-sort=\\"default\\"]")');
    await sleep(80);
  });

  await test('单节点测速：浏览器预览拒绝并如实提示，不伪造延迟', async () => {
    await rowAct('Alpha · 东京', 'ping');
    await toastHas('浏览器预览不发起真实 TCP 测速');
    const n = (await state()).nodes.find((x) => x.name === 'Alpha · 东京');
    eq(n.latency, null, '延迟保持空');
    eq(n._pinging, undefined, '无残留测速状态');
    includes(await js('__t.text("tr[data-node] .lat")'), '未测', '未测节点显示「未测」而非「超时」');
    eq(await rowLat('Gamma · 洛杉矶'), '不适用（UDP）', 'hysteria2 节点显示「不适用（UDP）」');
  });

  await test('全部测速：浏览器预览拒绝，不产生假延迟', async () => {
    await js('__t.click("[data-act=\\"ping-all\\"]")');
    await toastHas('浏览器预览不发起真实 TCP 测速');
    const s = await state();
    assert(s.nodes.every((n) => n.latency == null), '全部节点延迟仍为空');
  });

  await test('删除节点：取消不删、确认后移除并更新 KPI', async () => {
    await rowAct('Beta · 新加坡', 'del');
    await waitFor('__t.count(".overlay [data-act=\\"ok\\"]") === 1', 2000);
    await js('__t.click(".overlay [data-act=\\"cancel\\"]")');
    await waitFor('__t.count(".overlay") === 0', 2000);
    eq((await state()).nodes.length, 3, '取消后仍为 3');
    await rowAct('Beta · 新加坡', 'del');
    await waitFor('__t.count(".overlay [data-act=\\"ok\\"]") === 1', 2000);
    await js('__t.click(".overlay [data-act=\\"ok\\"]")');
    await waitFor('__t.count("tr[data-node]") === 2', 2500);
    await toastHas('节点已删除');
    eq((await state()).nodes.map((n) => n.name), ['Alpha · 东京', 'Gamma · 洛杉矶'], '剩余节点');
    eq((await js('__t.texts(".kpi .kv")'))[0], '2个', '节点总数 KPI');
  });

  /* ---------------------------------------------------------------- 订阅与延迟语义 */
  section('订阅导入 · Base64 解码 / 订阅地址 / Clash YAML / UDP 测速语义');
  await reset();
  await go('nodes');
  await test('粘贴 Base64 订阅内容：自动解析预览（无需先点解析），识别 US / SG 地区码', async () => {
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count("#imp-text") === 1', 2000);
    await js(`__t.set('#imp-text', ${JSON.stringify(SUB_B64)})`);
    /* no click on 解析预览: the preview must appear on its own */
    await waitFor('__t.count("#imp-preview .ip-row") === 4', 4000);
    includes(await js('__t.text("#imp-preview")'), 'Base64 订阅', '格式徽章');
    includes(await js('__t.text("#imp-preview")'), '可导入 4', '可导入数');
    eq(await js('__t.count("#imp-preview .badge-warn")'), 0, '无忽略行');
    eq(await js('__t.texts("#imp-preview .ip-row .proto")'), ['vless', 'vless', 'hysteria2', 'trojan'], '解析协议');
    eq(await js('__t.q("[data-act=\\"confirm\\"]").disabled'), false, '确认按钮可用');
  });

  await test('确认导入 Base64 订阅：地区码 US/US/US/SG、未测显示「未测」、UDP 显示「不适用」', async () => {
    await js('__t.click("[data-act=\\"confirm\\"]")');
    await waitFor('__t.count("tr[data-node]") === 4 && __t.count(".overlay") === 0', 4000);
    await toastHas('已导入 4 个节点');
    const s = await state();
    eq(s.nodes.map((n) => n.name), ['US NODE A', 'US NODE B', 'US HY2 NODE', 'SG Trojan'], '节点顺序');
    eq(s.nodes.map((n) => n.cc), ['US', 'US', 'US', 'SG'], '地区码识别');
    eq(s.nodes[0].transport, 'REALITY', 'REALITY 传输');
    eq(s.nodes[1].transport, 'XHTTP', 'XHTTP 传输');
    eq(s.nodes[2].port, 20000, 'HY2 端口');
    assert(s.nodes.every((n) => n.latency == null), '不伪造延迟');
    assert(s.logs.some((l) => l.source === 'import' && l.msg.includes('已识别 Base64 订阅内容') && l.msg.includes('解析出 4 个节点')), 'Base64 订阅识别日志');
    assert(s.logs.some((l) => l.source === 'import' && l.msg.includes('导入完成：新增 4 个节点')), '导入日志');
    eq(await rowLat('US NODE A'), '未测', '未测节点显示未测');
    eq(await rowLat('US HY2 NODE'), '不适用（UDP）', 'hysteria2 显示不适用（UDP）');
    eq(await rowLat('SG Trojan'), '未测', '未测 trojan 显示未测');
  });

  await test('UDP/QUIC 节点测速：提示不适用，不发起 TCP 测速、不标记超时', async () => {
    await rowAct('US HY2 NODE', 'ping');
    await toastHas('TCP 握手测速不适用');
    const n = (await state()).nodes.find((x) => x.name === 'US HY2 NODE');
    eq(n.latency, null, '延迟保持空');
    assert(!n._timeout, '不标记超时');
    assert(!n._pinging, '无残留测速状态');
    eq(await rowLat('US HY2 NODE'), '不适用（UDP）', '仍显示不适用（UDP）');
  });

  await test('订阅地址：粘贴后自动尝试拉取，浏览器预览诚实拒绝且不伪造节点', async () => {
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count("#imp-text") === 1', 2000);
    await js(`__t.set('#imp-text', "https://sub.example.com/api/v1/client/subscribe?token=demo-token")`);
    /* auto-parse kicks in after a short debounce */
    await waitFor('__t.text("#imp-preview").includes("拉取失败")', 4000);
    includes(await js('__t.text("#imp-preview")'), '浏览器预览不发起订阅拉取', '诚实拒绝说明');
    includes(await js('__t.text("#imp-preview")'), '未导入', '未导入徽章');
    eq(await js('__t.count("#imp-preview .ip-row")'), 0, '无预览节点');
    /* the primary button is clickable: it retries, still refuses, and never imports */
    eq(await js('__t.q("[data-act=\\"confirm\\"]").disabled'), false, '主按钮可点击');
    await js('__t.click("[data-act=\\"confirm\\"]")');
    await toastHas('解析失败：浏览器预览不发起订阅拉取');
    await waitFor('__t.text("#imp-preview").includes("未导入") && __t.count("#imp-preview .ip-row") === 0', 3000);
    await js('__t.click(".modal [data-close]")');
    await waitFor('__t.count(".overlay") === 0', 2000);
    eq((await state()).nodes.length, 4, '节点数不变');
  });

  await test('Clash YAML 配置：明确提示不支持转换，点击导入也不会产生假节点', async () => {
    const yaml = ['mixed-port: 7890', 'proxies:', '  - name: US NODE', '    type: vless', '    server: us.example.org', '    port: 443', ''].join(String.fromCharCode(10));
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count("#imp-text") === 1', 2000);
    await js(`__t.set('#imp-text', ${JSON.stringify(yaml)})`);
    await js('__t.click("[data-act=\\"parse\\"]")');
    await waitFor('__t.text("#imp-preview").includes("Clash / Mihomo YAML")', 3000);
    includes(await js('__t.text("#imp-preview")'), 'Clash YAML', 'YAML 徽章');
    includes(await js('__t.text("#imp-preview")'), '暂不支持', '不支持说明');
    eq(await js('__t.count("#imp-preview .ip-row")'), 0, '无预览节点');
    /* primary button retries the parse and explains why nothing can be imported */
    await js('__t.click("[data-act=\\"confirm\\"]")');
    await toastHas('暂不支持转换');
    eq(await js('__t.count(".overlay")'), 1, '弹窗保持打开');
    await js('__t.click(".modal [data-close]")');
    await waitFor('__t.count(".overlay") === 0', 2000);
    eq((await state()).nodes.length, 4, '节点数不变');
  });

  await test('持久化：测速瞬时标记 _timeout / _pinging 不写入存档', async () => {
    await js(`import('/js/store.js').then((m) => { const n = m.store.state.nodes.find((x) => x.name === 'SG Trojan'); n._timeout = true; m.addLog('info', 'test', '触发保存'); })`);
    await sleep(800);
    const raw = JSON.parse(await js(`localStorage.getItem('netch-next-state')`));
    assert(raw.nodes.every((n) => !('_timeout' in n) && !('_pinging' in n)), '存档不应包含瞬时标记');
    eq(raw.nodes.length, 4, '存档节点数');
  });

  await test('两个订阅各自成组：名称默认取域名可改，卡片显示节点数，按订阅筛选', async () => {
    const mk = (defs) => defs.map(([name, proto, addr, port]) => ({ id: `${addr}`, name, protocol: proto, address: addr, port, cc: 'US', latency: null, udp: true, transport: 'TLS', tls: true, demo: false, raw: `${proto}://x@${addr}:${port}` }));
    const subData = {
      'https://sub1.example.org:8443/sub/tokenA': { nodes: mk([['机场一 · 东京', 'vless', 'jp1.example.org', 443], ['机场一 · 新加坡', 'trojan', 'sg1.example.org', 443]]), ignored: [], format: 'base64', clashYaml: false, bytes: 900 },
      'https://sub2.example.net/sub/tokenB': { nodes: mk([['机场二 · 美国', 'vless', 'us2.example.net', 443]]), ignored: [], format: 'base64', clashYaml: false, bytes: 700 },
    };
    await js(`(() => { window.__subData = ${JSON.stringify(subData)}; window.__bridge.fetchSubscription = async (url) => JSON.parse(JSON.stringify(window.__subData[url] || { nodes: [], ignored: ['x'], format: 'empty', clashYaml: false, bytes: 0 })); return true; })()`);
    /* subscription 1: name defaults to the host and can be renamed in the modal */
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count("#imp-text") === 1', 2000);
    await js(`__t.set('#imp-text', "https://sub1.example.org:8443/sub/tokenA")`);
    await waitFor('__t.count("#imp-preview .ip-row") === 2', 3000);
    eq(await js('__t.q("#imp-sub-row").hidden'), false, '订阅名称输入出现');
    eq(await js('__t.val("#imp-sub-name")'), 'sub1.example.org', '名称默认取订阅域名');
    includes(await js('__t.text("#imp-preview")'), '新订阅', '新订阅提示');
    await js('__t.set("#imp-sub-name", "主力机场")');
    await js('__t.click("[data-act=\\"confirm\\"]")');
    await waitFor('__t.count(".overlay") === 0', 3000);
    await toastHas('已保存订阅「主力机场」：2 个节点');
    let s = await state();
    eq(s.subscriptions.length, 1, '订阅数');
    eq(s.subscriptions[0].name, '主力机场', '订阅名');
    eq(s.nodes.filter((n) => n.subId === s.subscriptions[0].id).map((n) => n.name), ['机场一 · 东京', '机场一 · 新加坡'], '节点归入订阅组');
    assert(s.logs.some((l) => l.msg.includes('订阅「主力机场」导入完成：2 个节点')), '订阅导入日志');
    eq(await js('__t.texts(".sub-card .sub-name")'), ['主力机场'], '订阅卡片');
    includes(await js('__t.text(".sub-card .sub-meta")'), '2 个节点', '卡片节点数');
    /* subscription 2 keeps its own group */
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count("#imp-text") === 1', 2000);
    await js(`__t.set('#imp-text', "https://sub2.example.net/sub/tokenB")`);
    await waitFor('__t.count("#imp-preview .ip-row") === 1', 3000);
    eq(await js('__t.val("#imp-sub-name")'), 'sub2.example.net', '第二个订阅默认名');
    await js('__t.click("[data-act=\\"confirm\\"]")');
    await waitFor('__t.count(".overlay") === 0', 3000);
    s = await state();
    eq(s.subscriptions.map((x) => x.name), ['主力机场', 'sub2.example.net'], '两个订阅');
    eq(await js('__t.texts(".sub-card .sub-name")'), ['主力机场', 'sub2.example.net'], '两张订阅卡片');
    eq(await js('__t.count("tr[data-node]")'), 7, '节点总数 = 手工 4 + 订阅 3');
    eq((await js('__t.texts("[data-group]")')).includes('sub2.example.net'), true, '分组 chip 含订阅名');
    await js('__t.click("[data-sub-filter=\\"主力机场\\"]")');
    await sleep(120);
    eq(await js('__t.texts("tr[data-node] .n-name")'), ['机场一 · 东京', '机场一 · 新加坡'], '按订阅卡片筛选');
    includes(await js('__t.text(".sub-card.active .sub-name")'), '主力机场', '订阅卡片激活态');
    await js('__t.click("[data-sub-filter=\\"主力机场\\"]")');
    await sleep(120);
    eq(await js('__t.count("tr[data-node]")'), 7, '再次点击恢复全部');
  });

  await test('更新订阅：保留节点 id 与测速值，同步新增 / 更新 / 移除，场景引用回退', async () => {
    let s = await state();
    const sub1 = s.subscriptions.find((x) => x.name === '主力机场');
    const jp = s.nodes.find((n) => n.name === '机场一 · 东京');
    const sg = s.nodes.find((n) => n.name === '机场一 · 新加坡');
    await js(`import('/js/store.js').then((m) => { const n = m.store.state.nodes.find((x) => x.name === '机场一 · 东京'); n.latency = 66; })`);
    /* a scene bound to the node that will disappear from the subscription */
    await js(`import('/js/store.js').then((m) => m.addScene({ id: 'sc-sub-up', name: '订阅更新测试', icon: 'zap', nodeId: ${JSON.stringify(sg.id)}, modeIds: ['web/PAC (Bypass China)'], processes: [], hotkey: '', pinned: false, lastUsed: '从未使用' }))`);
    await js(`(() => { window.__subData['https://sub1.example.org:8443/sub/tokenA'] = { nodes: [
      { id: 'new-jp', name: '机场一 · 东京 II', protocol: 'vless', address: 'jp1.example.org', port: 443, cc: 'JP', latency: null, udp: true, transport: 'XHTTP', tls: true, demo: false, raw: 'vless://x@jp1.example.org:443' },
      { id: 'new-us', name: '机场一 · 洛杉矶', protocol: 'vless', address: 'us1.example.org', port: 443, cc: 'US', latency: null, udp: true, transport: 'TLS', tls: true, demo: false, raw: 'vless://x@us1.example.org:443' }
    ], ignored: [], format: 'base64', clashYaml: false, bytes: 950 }; return true; })()`);
    await js(`__t.click('[data-sub-update="${sub1.id}"]')`);
    await waitFor('__t.toasts().some((x) => x.includes("已更新"))', 4000);
    await toastHas('订阅「主力机场」已更新：新增 1 · 更新 1 · 移除 1');
    s = await state();
    eq(s.subscriptions.length, 2, '订阅数不变');
    const after1 = s.nodes.filter((n) => n.subId === sub1.id).map((n) => n.name).sort();
    eq(after1, ['机场一 · 东京 II', '机场一 · 洛杉矶'], '订阅一节点已同步');
    const jpAfter = s.nodes.find((n) => n.name === '机场一 · 东京 II');
    eq(jpAfter.id, jp.id, '同节点保留原 id（场景绑定不断）');
    eq(jpAfter.latency, 66, '保留原有测速结果');
    eq(jpAfter.transport, 'XHTTP', '字段已更新');
    assert(!s.nodes.some((n) => n.id === sg.id), '被移除的节点已删除');
    const sc = s.scenes.find((x) => x.id === 'sc-sub-up');
    assert(sc && sc.nodeId !== sg.id && s.nodes.some((n) => n.id === sc.nodeId), '引用被移除节点的场景回退到其它节点');
    assert(s.logs.some((l) => l.msg.includes('订阅「主力机场」已更新：新增 1 个节点，更新 1 个，移除 1 个')), '更新日志');
  });

  await test('删除订阅：确认后移除其节点与卡片，手工导入的节点不受影响', async () => {
    let s = await state();
    const sub2 = s.subscriptions.find((x) => x.name === 'sub2.example.net');
    await js(`__t.click('[data-sub-del="${sub2.id}"]')`);
    await waitFor('__t.count(".overlay [data-act=\\"ok\\"]") === 1', 2000);
    includes(await js('__t.text(".overlay .modal")'), '删除订阅「sub2.example.net」', '确认弹窗');
    await js('__t.click(".overlay [data-act=\\"ok\\"]")');
    await waitFor('__t.count(".overlay") === 0', 2000);
    await toastHas('订阅已删除');
    s = await state();
    eq(s.subscriptions.map((x) => x.name), ['主力机场'], '剩余订阅');
    assert(!s.nodes.some((n) => n.name === '机场二 · 美国'), '订阅二节点已移除');
    eq(await js('__t.texts(".sub-card .sub-name")'), ['主力机场'], '只剩一张订阅卡片');
    eq(s.nodes.length, 6, '剩余节点数 = 手工 4 + 订阅一 2');
    assert(s.logs.some((l) => l.msg.includes('已删除订阅「sub2.example.net」及其 1 个节点')), '删除日志');
  });

  /* ---------------------------------------------------------------- 场景与指定进程 */
  section('场景 · 只代理指定进程');
  await seedState({ nodes: NODES });
  await go('scenes');
  await test('新建场景抽屉：未选进程模式时不显示目标进程字段', async () => {
    await js('__t.click("[data-act=\\"new\\"]")');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 2000);
    eq(await js('__t.q("#sc-proc-field").hidden'), true, '目标进程字段隐藏');
    eq(await js('__t.count("[data-mode=\\"process/Custom\\"]")'), 1, '存在指定进程模式按钮');
    eq(await js('__t.count("[data-mode=\\"process/Global\\"]")'), 1, '存在全局进程模式按钮');
    includes(await js('__t.text("[data-mode=\\"process/Custom\\"]")'), '指定进程', '按钮文案');
  });

  await test('新建场景自动命名：只按所选模式命名（不含节点信息），手动改写后不再覆盖', async () => {
    eq(await js('__t.val("#sc-name")'), '新场景', '未选模式时默认名称');
    await js('__t.click("[data-mode=\\"process/Global\\"]")');
    await sleep(80);
    eq(await js('__t.val("#sc-name")'), '全局进程', '选择模式后按模式名自动命名');
    await js('__t.click("[data-node=\\"n2\\"]")');
    await sleep(80);
    eq(await js('__t.val("#sc-name")'), '全局进程', '切换节点不改名称（不含节点信息）');
    await js('__t.click("[data-mode=\\"tun/Global TUN\\"]")');
    await sleep(80);
    eq(await js('__t.val("#sc-name")'), '全局进程 + TUN 全局', '多模式按模式名叠加');
    await js('__t.click("[data-mode=\\"tun/Global TUN\\"]")');
    await sleep(80);
    await js('__t.set("#sc-name", "我的自定义场景")');
    await js('__t.click("[data-mode=\\"process/Global\\"]")');
    await sleep(80);
    eq(await js('__t.val("#sc-name")'), '我的自定义场景', '手动改写后不再被自动覆盖');
    /* leave the drawer as later tests expect: no mode selected, first node, auto name restored */
    await js('__t.set("#sc-name", "")');
    await js('__t.click("[data-node=\\"n1\\"]")');
    await sleep(60);
    eq(await js('__t.val("#sc-name")'), '新场景', '清空后恢复默认名称');
  });

  await test('选择「指定进程」：字段出现，未填进程保存被拦截', async () => {
    await js('__t.click("[data-mode=\\"process/Custom\\"]")');
    await sleep(60);
    eq(await js('__t.q("#sc-proc-field").hidden'), false, '目标进程字段显示');
    includes(await js('__t.text("#sc-proc-list")'), '尚未指定进程（必填）', '必填提示');
    await js('__t.set("#sc-name", "只代理游戏")');
    await js('__t.click("[data-act=\\"save\\"]")');
    await toastHas('「指定进程」模式需要填写至少一个进程名');
    eq(await js('__t.count(".drawer-wrap .drawer")'), 1, '抽屉未关闭');
  });

  await test('添加进程：回车添加、逗号分隔、路径取文件名、大小写去重', async () => {
    await js('__t.set("#sc-proc-input", "TslGame.exe")');
    await js('__t.key("#sc-proc-input", { key: "Enter" })');
    await sleep(60);
    eq(await js('__t.texts("#sc-proc-list .proc-chip .mono")'), ['TslGame.exe'], '回车添加');
    await js('__t.set("#sc-proc-input", "C:\\\\Games\\\\game.exe, chrome.exe")');
    await js('__t.click("[data-act=\\"add-proc\\"]")');
    await sleep(60);
    eq(await js('__t.texts("#sc-proc-list .proc-chip .mono")'), ['TslGame.exe', 'game.exe', 'chrome.exe'], '批量添加 + 取文件名');
    eq(await js('__t.val("#sc-proc-input")'), '', '输入框已清空');
    await js('__t.set("#sc-proc-input", "TSLGAME.EXE")');
    await js('__t.click("[data-act=\\"add-proc\\"]")');
    await toastHas('该进程已在列表中');
    eq(await js('__t.count("#sc-proc-list .proc-chip")'), 3, '去重后仍为 3');
    await js('__t.click("#sc-proc-list [data-rm-proc=\\"1\\"]")');
    await sleep(60);
    eq(await js('__t.texts("#sc-proc-list .proc-chip .mono")'), ['TslGame.exe', 'chrome.exe'], '移除 game.exe');
  });

  await test('扫描文件夹：列出 .exe、勾选添加并去重，取消不修改', async () => {
    const mockErr = await js(`window.__bridge.scanFolder('C:/Games').then(() => '', (e) => e.message)`);
    includes(mockErr, '浏览器预览无法扫描本机文件夹', '浏览器预览如实拒绝扫描');
    await js(`(() => { window.__bridge.pickFolder = async () => 'C:/Games/Demo'; window.__bridge.scanFolder = async () => ['chrome.exe', 'Launcher.exe', 'NewProc.exe']; return true; })()`);
    await js('__t.click("[data-act=\\"scan-folder\\"]")');
    await waitFor('__t.count("#sc-scan-result .scan-item") === 3', 2500);
    includes(await js('__t.text("#sc-scan-result .scan-head")'), '找到 3 个 .exe', '扫描计数');
    includes(await js('__t.text("#sc-scan-result .scan-head")'), '已选 3 个', '默认全选');
    /* cancel first: panel closes and the process list stays untouched */
    await js('__t.click("[data-act=\\"scan-cancel\\"]")');
    await waitFor('__t.q("#sc-scan-result").hidden === true', 2000);
    eq(await js('__t.count("#sc-proc-list .proc-chip")'), 2, '取消后不新增进程');
    /* scan again, uncheck the process already in the list, then add */
    await js('__t.click("[data-act=\\"scan-folder\\"]")');
    await waitFor('__t.count("#sc-scan-result .scan-item") === 3', 2500);
    await js('__t.click("#sc-scan-result [data-scan-i=\\"0\\"]")');
    await sleep(60);
    includes(await js('__t.text("#sc-scan-result .scan-head")'), '已选 2 个', '取消勾选后计数更新');
    await js('__t.click("[data-act=\\"scan-add\\"]")');
    await sleep(80);
    await toastHas('已从文件夹添加 2 个进程');
    eq(await js('__t.texts("#sc-proc-list .proc-chip .mono")'), ['TslGame.exe', 'chrome.exe', 'Launcher.exe', 'NewProc.exe'], '按勾选添加（已在列表的 chrome.exe 不重复）');
    eq(await js('__t.q("#sc-scan-result").hidden'), true, '添加后扫描面板关闭');
    await js('__t.click("#sc-proc-list [data-rm-proc=\\"2\\"]")');
    await sleep(50);
    await js('__t.click("#sc-proc-list [data-rm-proc=\\"2\\"]")');
    await sleep(50);
    eq(await js('__t.texts("#sc-proc-list .proc-chip .mono")'), ['TslGame.exe', 'chrome.exe'], '移除新增进程恢复原列表');
  });

  await test('运行中的进程：列出本机进程（商店应用可勾选）并添加到目标进程', async () => {
    const mockErr = await js(`window.__bridge.listProcesses().then(() => '', (e) => e.message)`);
    includes(mockErr, '浏览器预览无法枚举本机进程', '浏览器预览如实拒绝枚举');
    await js(`(() => { window.__bridge.listProcesses = async () => ['StoreApp.exe', 'msedgewebview2.exe', 'chrome.exe']; return true; })()`);
    await js('__t.click("[data-act=\\"list-procs\\"]")');
    await waitFor('__t.count("#sc-scan-result .scan-item") === 3', 2500);
    includes(await js('__t.text("#sc-scan-result .scan-head")'), '运行中的进程：共 3 个', '进程面板标题');
    eq(await js('__t.count("#sc-scan-result .scan-item.on")'), 0, '默认不勾选任何进程');
    await js('__t.click("#sc-scan-result [data-scan-i=\\"0\\"]")');
    await js('__t.click("#sc-scan-result [data-scan-i=\\"1\\"]")');
    await sleep(60);
    includes(await js('__t.text("#sc-scan-result .scan-head")'), '已选 2 个', '勾选计数');
    await js('__t.click("[data-act=\\"scan-add\\"]")');
    await sleep(80);
    await toastHas('已从运行中的进程添加 2 个进程');
    eq(await js('__t.texts("#sc-proc-list .proc-chip .mono")'), ['TslGame.exe', 'chrome.exe', 'StoreApp.exe', 'msedgewebview2.exe'], '进程名原样加入（商店进程名保留点号）');
    await js('__t.click("#sc-proc-list [data-rm-proc=\\"2\\"]")');
    await sleep(50);
    await js('__t.click("#sc-proc-list [data-rm-proc=\\"2\\"]")');
    await sleep(50);
    eq(await js('__t.texts("#sc-proc-list .proc-chip .mono")'), ['TslGame.exe', 'chrome.exe'], '移除新增进程恢复原列表');
  });

  await test('保存场景：processes 写入状态，卡片徽章显示「进程 · 进程名」', async () => {
    await js('__t.click("[data-act=\\"save\\"]")');
    await waitFor('__t.count(".drawer-wrap") === 0 && __t.count(".scene-card") === 1', 2500);
    await toastHas('场景已创建');
    const s = await state();
    eq(s.scenes.length, 1, '场景数');
    eq(s.scenes[0].name, '只代理游戏', '名称');
    eq(s.scenes[0].modeIds, ['process/Custom'], '模式');
    eq(s.scenes[0].processes, ['TslGame.exe', 'chrome.exe'], '目标进程');
    eq(s.scenes[0].nodeId, 'n1', '默认绑定首个节点');
    includes(await js('__t.text(".scene-card .badge")'), '进程 · TslGame.exe / chrome.exe', '卡片徽章');
    includes(await js('__t.text(".scene-card .sc-sub")'), '1 个模式组合', '卡片副标题');
  });

  await test('编辑场景：进程 chip 预填、快捷键录制与 Esc 取消录制', async () => {
    await cardAct('只代理游戏', 'edit');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 2000);
    eq(await js('__t.val("#sc-name")'), '只代理游戏', '名称预填');
    eq(await js('__t.texts("#sc-proc-list .proc-chip .mono")'), ['TslGame.exe', 'chrome.exe'], '进程预填');
    await js('__t.click("#sc-hotkey")');
    await js('__t.key("document", { key: "1", ctrlKey: true, altKey: true })');
    await sleep(60);
    eq(await js('__t.val("#sc-hotkey")'), 'Ctrl+Alt+1', '快捷键录制');
    await js('__t.click("#sc-hotkey")');
    await js('__t.key("document", { key: "Escape" })');
    await sleep(80);
    eq(await js('__t.val("#sc-hotkey")'), 'Ctrl+Alt+1', 'Esc 取消录制保留旧值');
    eq(await js('__t.count(".drawer-wrap .drawer")'), 1, 'Esc 不关闭抽屉');
    await js('__t.click("[data-act=\\"save\\"]")');
    await waitFor('__t.count(".drawer-wrap") === 0', 2000);
    eq((await state()).scenes[0].hotkey, 'Ctrl+Alt+1', '快捷键已保存');
  });

  await test('全局进程模式：不填进程也可保存，徽章为「进程 · 全局进程」', async () => {
    await js('__t.click("[data-act=\\"new\\"]")');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 2000);
    await js('__t.set("#sc-name", "全局进程场景")');
    await js('__t.click("[data-mode=\\"process/Global\\"]")');
    await sleep(50);
    eq(await js('__t.q("#sc-proc-field").hidden'), false, '进程字段仍显示');
    includes(await js('__t.text("#sc-proc-list")'), '留空则按所选进程模式的默认范围生效', '可留空提示');
    await js('__t.click("[data-act=\\"save\\"]")');
    await waitFor('__t.count(".scene-card") === 2', 2500);
    const s = await state();
    const sc = s.scenes.find((x) => x.name === '全局进程场景');
    eq(sc.modeIds, ['process/Global'], '模式');
    eq(sc.processes, [], '无目标进程');
    const badges = await js('__t.texts(".scene-card .badge")');
    assert(badges.some((b) => b.includes('进程 · 全局进程')), '全局进程徽章');
  });

  await test('多模式叠加：指定进程 + TUN，进程必填校验仍生效', async () => {
    await js('__t.click("[data-act=\\"new\\"]")');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 2000);
    await js('__t.set("#sc-name", "进程加TUN")');
    await js('__t.click("[data-mode=\\"process/Custom\\"]")');
    await js('__t.click("[data-mode=\\"tun/Global TUN\\"]")');
    await sleep(50);
    await js('__t.click("[data-act=\\"save\\"]")');
    await toastHas('「指定进程」模式需要填写至少一个进程名');
    await js('__t.set("#sc-proc-input", "a.exe")');
    await js('__t.click("[data-act=\\"add-proc\\"]")');
    await js('__t.click("[data-act=\\"save\\"]")');
    await waitFor('__t.count(".scene-card") === 3', 2500);
    const sc = (await state()).scenes.find((x) => x.name === '进程加TUN');
    eq(sc.modeIds.slice().sort(), ['process/Custom', 'tun/Global TUN'], '双模式');
    eq(sc.processes, ['a.exe'], '进程');
  });

  await test('场景筛选、复制、固定、删除（含取消）', async () => {
    await js('__t.click("[data-filter=\\"pinned\\"]")');
    await sleep(80);
    eq(await js('__t.count(".scene-card")'), 0, '无固定场景时筛选为空');
    await js('__t.click("[data-filter=\\"all\\"]")');
    await sleep(80);
    eq(await js('__t.count(".scene-card")'), 3, '全部场景');
    await cardAct('只代理游戏', 'dup');
    await waitFor('__t.count(".scene-card") === 4', 2000);
    const dup = (await state()).scenes.find((x) => x.name === '只代理游戏 副本');
    eq(dup.processes, ['TslGame.exe', 'chrome.exe'], '副本保留进程');
    await cardAct('只代理游戏 副本', 'pin');
    await sleep(80);
    eq((await state()).scenes.find((x) => x.name === '只代理游戏 副本').pinned, true, '固定生效');
    await cardAct('只代理游戏 副本', 'del');
    await waitFor('__t.count(".overlay [data-act=\\"ok\\"]") === 1', 2000);
    await js('__t.click(".overlay [data-act=\\"cancel\\"]")');
    await waitFor('__t.count(".overlay") === 0', 2000);
    eq((await state()).scenes.length, 4, '取消不删');
    await cardAct('只代理游戏 副本', 'del');
    await waitFor('__t.count(".overlay [data-act=\\"ok\\"]") === 1', 2000);
    await js('__t.click(".overlay [data-act=\\"ok\\"]")');
    await waitFor('__t.count(".scene-card") === 3', 2500);
    await toastHas('场景已删除');
  });

  await test('场景编辑器 Esc 与遮罩点击关闭', async () => {
    await js('__t.click("[data-act=\\"new\\"]")');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 2000);
    await js('__t.key("document", { key: "Escape" })');
    await waitFor('__t.count(".drawer-wrap") === 0', 2000);
    await js('__t.click("[data-act=\\"new\\"]")');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 2000);
    await js('__t.mousedown(".drawer-wrap")');
    await waitFor('__t.count(".drawer-wrap") === 0', 2000);
  });

  /* ---------------------------------------------------------------- 总览运行态 */
  section('总览 · 启停 / 遥测 / 演示引擎声明');
  await seedState({ nodes: NODES, scenes: SCENES });
  await test('总览场景速启：显示 2 个场景卡与新建卡，hero 取首个固定场景', async () => {
    eq(await js('__t.count(".scene-tile")'), 2, '场景卡数');
    eq(await js('__t.text(".hero-name")'), '只代理游戏', 'hero 场景');
    includes(await js('__t.text(".hero-modes")'), '进程 · TslGame.exe / game.exe', 'hero 模式标签');
    includes(await js('__t.text(".hero-node")'), 'Alpha · 东京', 'hero 节点');
    includes(await js('__t.text("[data-live=\\"lat\\"]")'), '42', '节点延迟');
    includes(await js('__t.text(".page-head .sub")'), '2 个场景 · 已导入 3 个节点', '副标题计数');
  });

  await test('总览场景卡：点击节点行选择 / 更换节点，缺节点场景可一键修复', async () => {
    await js(`import('/js/store.js').then((m) => m.updateScene('sc-a', { nodeId: '' }))`);
    await go('overview');
    eq(await js('__t.q(".hero-cta [data-act=\\"power\\"]").disabled'), true, '缺节点时启动按钮禁用');
    includes(await js('__t.text(".scene-tile[data-scene=\\"sc-a\\"] .st-node")'), '未选择节点 · 点击选择', '卡片提示未选择节点');
    includes(await js('__t.text(".hero-node")'), '场景还没有绑定节点', 'hero 提示缺节点');
    await js('__t.click(".scene-tile[data-scene=\\"sc-a\\"] [data-act=\\"pick-node\\"]")');
    await waitFor('__t.count(".overlay .pick-item") === 3', 2000);
    includes(await js('__t.text(".overlay .modal-head")'), '为「只代理游戏」选择节点', '选择器标题');
    eq(await js('__t.count(".overlay .pick-item.active")'), 0, '当前无选中节点');
    await js('__t.click(".overlay [data-pick-node=\\"n2\\"]")');
    await waitFor('__t.count(".overlay") === 0', 2000);
    await toastHas('已选择节点「Beta · 新加坡」');
    eq((await state()).scenes.find((x) => x.id === 'sc-a').nodeId, 'n2', '节点已写入场景');
    includes(await js('__t.text(".scene-tile[data-scene=\\"sc-a\\"] .st-node")'), 'Beta · 新加坡', '卡片显示新节点');
    eq(await js('__t.q(".hero-cta [data-act=\\"power\\"]").disabled'), false, '选择后启动按钮可用');
    includes((await state()).logs.map((l) => l.msg).join('|'), '场景「只代理游戏」已选择节点：Beta · 新加坡', '选择日志');
    /* clicking the node row must not start the scene */
    eq((await state()).engine.phase, 'idle', '选择节点不触发启动');
    await js(`import('/js/store.js').then((m) => m.updateScene('sc-a', { nodeId: 'n1' }))`);
    await go('overview');
  });

  await test('启动场景：顶栏加速中、演示引擎声明，不伪造速率与连接日志', async () => {
    await js('__t.click(".hero-cta [data-act=\\"power\\"]")');
    await waitUntil(async () => (await state()).engine.phase === 'running', 8000);
    await waitFor('__t.text("#tbStatus").includes("加速中")', 3000);
    includes(await js('__t.text("[data-live=\\"telem-badge\\"]")'), '演示引擎', '遥测徽章');
    includes(await js('__t.text(".mini-conn tbody")'), '当前为演示引擎，不采集真实连接', '连接占位声明');
    includes(await js('__t.text("[data-live=\\"lat\\"]")'), '42', '运行延迟');
    await sleep(1100);
    const s = await state();
    assert(s.logs.some((l) => l.level === 'warn' && l.msg.includes('未加载内核驱动，未接管系统流量')), '演示引擎声明日志');
    eq(s.telemetry.down, 0, '下行速率如实为 0');
    eq(s.telemetry.up, 0, '上行速率如实为 0');
    eq(s.telemetry.latency, 42, '运行延迟取节点实测值');
    assert(s.telemetry.downSeries.every((v) => v === 0), '遥测曲线无虚构流量');
    const fakeLog = s.logs.find((l) => /规则命中：|隧道保活|AioDNS 命中缓存|新连接：/.test(l.msg));
    assert(!fakeLog, '不应伪造连接 / DNS / 保活日志');
    includes(await js('__t.text(".telem-chart")'), '演示引擎不采集真实流量', '遥测卡片声明');
  });

  await test('运行中切换其它场景：提示先停止，不直接切换', async () => {
    await js('__t.click(".scene-tile[data-scene=\\"sc-b\\"]")');
    await toastHas('请先停止后再切换');
    eq((await state()).engine.sceneId, 'sc-a', '当前场景不变');
  });

  await test('停止场景：回到待机、遥测归零、日志记录停止', async () => {
    await js('__t.click(".hero-cta [data-act=\\"power\\"]")');
    await waitUntil(async () => (await state()).engine.phase === 'idle', 6000);
    await waitFor('__t.text("#tbStatus").includes("待机")', 3000);
    const s = await state();
    eq(s.telemetry.latency, null, '遥测延迟归零');
    assert(s.logs.some((l) => l.msg.includes('演示引擎已停止')), '停止日志');
    eq(await js('__t.text(".hero-cta [data-act=\\"power\\"]")').then((x) => x.includes('启动加速')), true, '按钮恢复启动');
  });

  /* ---------------------------------------------------------------- 模式页交互 */
  section('模式页 · 筛选 / 开关');
  await go('modes');
  await test('模式筛选：类型卡与 chip 切换', async () => {
    await js('__t.click("[data-filter=\\"tun\\"]")');
    await waitFor('__t.count(".mode-card") === 2', 2000);
    await js('__t.click("[data-type=\\"process\\"]")');
    await waitFor('__t.count(".mode-card") === 4', 2000);
    await js('__t.click("[data-type=\\"process\\"]")');
    await waitFor('__t.count(".mode-card") === 10', 2000);
  });

  await test('启用 / 停用模式：状态写入并影响筛选计数', async () => {
    await js('__t.click("[data-toggle=\\"tun/Global TUN\\"]")');
    await sleep(120);
    let m = (await state()).modes.find((x) => x.id === 'tun/Global TUN');
    eq(m.enabled, false, '已停用');
    assert(await js(`__t.q('.mode-card[data-mode="tun/Global TUN"]').classList.contains('off')`), '卡片置灰');
    includes(await js('__t.text("[data-filter=\\"tun\\"] .count")'), '2', '类型 chip 计数仍为 2（总数）');
    await js('__t.click("[data-toggle=\\"tun/Global TUN\\"]")');
    await sleep(120);
    m = (await state()).modes.find((x) => x.id === 'tun/Global TUN');
    eq(m.enabled, true, '重新启用');
  });

  await test('重新加载 / 新建进程模式：诚实提示，不伪造结果', async () => {
    await js('__t.click("[data-act=\\"reload\\"]")');
    await toastHas('模式列表为内置预设');
    await js('__t.click("[data-act=\\"new-mode\\"]")');
    await toastHas('自定义模式编辑器尚未实现');
  });

  await test('模式页使用指引：说明「先在场景里组合再启动」，可跳转场景页', async () => {
    includes(await js('__t.text(".modes-guide")'), '到「场景」里组合使用', '使用步骤');
    includes(await js('__t.text(".modes-guide")'), '启用 / 停用预设', '开关含义');
    await js('__t.click(".modes-guide [data-act=\\"go-scenes\\"]")');
    await waitFor('location.hash === "#/scenes"', 2500);
  });

  /* ---------------------------------------------------------------- 连接页运行态 */
  section('连接页 · 运行态声明');
  await go('overview');
  await js('__t.click(".hero-cta [data-act=\\"power\\"]")');
  await waitUntil(async () => (await state()).engine.phase === 'running', 8000);
  await go('connections');
  await test('运行中连接页：明确标注演示引擎不采集真实连接', async () => {
    includes(await js('__t.text(".page-head .page-actions .badge")'), '演示引擎 · 无真实连接', '状态徽章');
    includes(await js('__t.text(".conn-toolbar")'), 'ETW 直连观测 · 未接入', '工具栏声明');
    includes(await js('__t.text(".conn-table tbody")'), '演示引擎不采集真实连接', '空态声明');
    eq(await js('__t.count(".conn-table tbody tr")'), 1, '仅占位行');
    eq((await js('__t.texts(".conn-stat .cv")'))[0], '0条', '活动连接 0');
    eq(await js('__t.count("[data-rule]")'), 4, '规则筛选 4 项');
    await js('__t.set("#conn-search", "chrome")');
    await sleep(90);
    includes(await js('__t.text(".conn-table tbody")'), '演示引擎不采集真实连接', '搜索后仍为空');
    await js('__t.set("#conn-search", "")');
  });

  await test('运行中总览最近日志实时刷新且含演示引擎声明', async () => {
    await go('overview');
    await waitFor('__t.count(".mini-log .log-line") >= 3', 3000);
    includes(await js('__t.text(".mini-log")'), '演示引擎', '日志内容');
  });

  await test('停止引擎恢复待机', async () => {
    await js('__t.click(".hero-cta [data-act=\\"power\\"]")');
    await waitUntil(async () => (await state()).engine.phase === 'idle', 6000);
  });

  /* ---------------------------------------------------------------- 日志页 */
  section('日志页 · 级别 / 搜索高亮 / 复制 / 清空');
  await go('logs');
  await test('级别筛选与关键词高亮', async () => {
    await js(`import('/js/store.js').then((m) => m.addLog('warn', 'test', '这是一条告警测试日志'))`);
    await waitFor('__t.count(".log-line") >= 3', 2000);
    const total = (await state()).logs.length;
    eq(await js('__t.texts(".chip-row [data-level]")').then((a) => a.length), 6, '级别 chip 数');
    await js('__t.click("[data-level=\\"warn\\"]")');
    await waitFor('__t.count(".log-line") >= 1 && __t.texts(".log-line").every((x) => x.includes("WARN"))', 2000);
    includes(await js('__t.text("#log-term")'), '告警测试日志', 'WARN 过滤');
    await js('__t.click("[data-level=\\"all\\"]")');
    await waitFor(`__t.count(".log-line") === ${total}`, 2000);
    await js('__t.set("#log-search", "告警测试")');
    await waitFor('__t.count(".log-line mark") >= 1', 2000);
    eq(await js('__t.count(".log-line")'), 1, '搜索命中 1 行');
    includes(await js('__t.text(".log-line mark")'), '告警测试', '高亮文本');
    await js('__t.set("#log-search", "")');
    await sleep(100);
  });

  await test('复制日志与清空日志', async () => {
    await js('__t.click("[data-act=\\"copy\\"]")');
    await toastHas('日志已复制');
    await js('__t.click("[data-act=\\"clear\\"]")');
    await waitFor('__t.count(".log-line") === 1', 2500);
    const s = await state();
    eq(s.logs.length, 1, '清空后仅 1 条');
    includes(s.logs[0].msg, '日志已清空', '清空记录');
    await toastHas('日志已清空');
  });

  /* ---------------------------------------------------------------- 设置页 */
  section('设置页 · 分区 / 主题 / 强调色 / 动效 / 端口 / NAT / 向导');
  await seedState({ nodes: NODES, scenes: SCENES });
  await go('settings');
  await test('6 个分区与导航滚动联动', async () => {
    eq(await js('__t.count(".set-section")'), 6, '分区数');
    eq(await js('__t.texts("#set-nav [data-section]")').then((a) => a.length), 6, '导航项');
    await js('__t.click("#set-nav [data-section=\\"engine\\"]")');
    await sleep(900);
    eq(await js('__t.q("#set-nav [data-section=\\"engine\\"]").classList.contains("active")'), true, '引擎分区高亮');
    await js('__t.click("#set-nav [data-section=\\"maintenance\\"]")');
    await sleep(1100);
    eq(await js('__t.q("#set-nav [data-section=\\"maintenance\\"]").classList.contains("active")'), true, '滚到底部高亮维护');
  });

  await test('强调色与动效切换即时生效', async () => {
    await js('__t.click("[data-accent-set=\\"cyan\\"]")');
    await sleep(80);
    eq(await js('document.documentElement.dataset.accent'), 'cyan', '强调色 cyan');
    await js('__t.click("[data-accent-set=\\"volt\\"]")');
    await sleep(80);
    eq(await js('document.documentElement.dataset.accent'), 'volt', '强调色 volt');
    await js('__t.click("[data-seg=\\"motion\\"][data-val=\\"reduced\\"]")');
    await sleep(80);
    eq(await js('document.documentElement.dataset.motion'), 'reduced', '动效精简');
    await js('__t.click("[data-seg=\\"motion\\"][data-val=\\"full\\"]")');
    await sleep(80);
    eq(await js('document.documentElement.dataset.motion'), 'full', '动效完整');
  });

  await test('通用开关、语言与 AioDNS 传输方式写入设置', async () => {
    await js('__t.check("[data-set=\\"autoConnect\\"]", true)');
    await sleep(100);
    eq((await state()).settings.autoConnect, true, 'autoConnect');
    await js('__t.change("[data-set=\\"language\\"]", "en-US")');
    await sleep(100);
    eq((await state()).settings.language, 'en-US', '语言');
    await js('__t.change("[data-set=\\"language\\"]", "zh-CN")');
    await js('__t.click("[data-seg=\\"aiodnsMode\\"][data-val=\\"DoT\\"]")');
    await sleep(100);
    eq((await state()).settings.aiodnsMode, 'DoT', 'AioDNS 模式');
    await js('__t.click("[data-seg=\\"aiodnsMode\\"][data-val=\\"DoH\\"]")');
  });

  await test('端口钳制 1024–65535，核心路径保存', async () => {
    await js('__t.change("#set-mixed-port", "80")');
    await sleep(80);
    eq(await js('__t.val("#set-mixed-port")'), '1024', '下限钳制');
    await js('__t.change("#set-mixed-port", "99999")');
    await sleep(80);
    eq(await js('__t.val("#set-mixed-port")'), '65535', '上限钳制');
    await js('__t.change("#set-mixed-port", "2080")');
    await sleep(80);
    eq((await state()).settings.mixedPort, 2080, '端口写回 2080');
    await js('__t.set("#set-core-path", "C:\\\\core\\\\mihomo.exe")');
    await js('__t.change("#set-core-path", "C:\\\\core\\\\mihomo.exe")');
    await toastHas('自定义核心路径已保存');
    eq((await state()).settings.customCorePath, 'C:\\core\\mihomo.exe', '核心路径');
    await js('__t.change("#set-core-path", "")');
    await sleep(80);
  });

  await test('NAT 检测：浏览器预览如实显示「未执行」，不伪造 IP 与 RTT', async () => {
    await js('__t.click("[data-act=\\"nat\\"]")');
    await waitFor('__t.count(".nat-result") === 1', 4000);
    includes(await js('__t.text(".nat-result")'), '未执行（浏览器预览）', 'NAT 结果');
    includes(await js('__t.text(".nat-result")'), 'STUN 探测由 Rust 后端执行', '详情说明');
    assert(await js(`__t.q('.nat-result .badge').classList.contains('badge-warn')`), '告警徽章');
    assert(!(await js('__t.text(".nat-result")')).includes('ms'), '不应出现假 RTT');
    const s = await state();
    eq(s.nat.ok, false, 'nat.ok=false');
    eq(s.nat.publicIp, '', '无假公网 IP');
    assert(s.logs.some((l) => l.source === 'nat' && l.level === 'warn' && l.msg.includes('未执行')), 'NAT 日志');
    eq(await js('__t.q("[data-act=\\"nat\\"]").disabled'), false, '按钮恢复');
    await toastHas('NAT 检测未执行');
  });

  await test('环境自检列表 12 项、版本行 v0.4.15、检查更新诚实提示', async () => {
    eq(await js('__t.count("#sec-system .health-row")'), 12, '自检行数');
    includes(await js('__t.text("#sec-system .health-list")'), '未检测（浏览器预览）', '自检说明');
    includes(await js('__t.text("#sec-maintenance")'), 'Netch Next v0.4.15', '版本行');
    await js('__t.click("[data-act=\\"check-update\\"]")');
    await toastHas('当前版本 v0.4.15（尚未接入更新服务器）');
    await js('__t.click("[data-act=\\"open-dir\\"]")');
    await sleep(80);
  });

  await test('设置持久化：重载后 autoConnect 与强调色保持', async () => {
    await sleep(750);
    await navigate(BASE);
    const s = await state();
    eq(s.settings.autoConnect, true, 'autoConnect 持久化');
    eq(s.settings.aiodnsMode, 'DoH', 'aiodnsMode 持久化');
    await go('settings');
    eq(await js('__t.checked("[data-set=\\"autoConnect\\"]")'), true, '复选框回显');
    await js('__t.check("[data-set=\\"autoConnect\\"]", false)');
    await sleep(700);
  });

  await test('设置页「重新打开向导」：打开向导并可用 Esc 关闭', async () => {
    await js('__t.click("[data-act=\\"wizard\\"]")');
    await waitFor('__t.count(".overlay .wiz-steps") === 1', 2500);
    await js('__t.key("document", { key: "Escape" })');
    await waitFor('__t.count(".overlay") === 0', 2000);
  });

  /* ---------------------------------------------------------------- 关于页 */
  section('关于页 · 版本 / 环境 / 致谢 / 链接');
  await go('about');
  await test('关于页展示 v0.4.15、浏览器预览平台与 12 项致谢', async () => {
    includes(await js('__t.text(".about-hero h1")'), 'Netch Next', '标题');
    includes(await js('__t.text(".about-hero h1")'), 'v0.4.15', '版本徽章');
    includes(await js('__t.text(".about-info")'), '浏览器预览（无 Tauri 后端）', '平台');
    includes(await js('__t.text(".about-info")'), 'Tauri 2 · Rust', '运行时');
    eq(await js('__t.count(".credits-grid")'), 2, '致谢网格数');
    eq(await js('__t.qa(".credits-grid")[1].querySelectorAll(".credit").length'), 12, '开源组件致谢 12 项');
    eq(await js('__t.count(".about-links .link-tile")'), 5, '外链数');
    includes(await js('__t.q(".about-links .link-tile").getAttribute("href")'), 'github.com/ifwqu/Netch-Rust', '仓库链接');
  });

  /* ---------------------------------------------------------------- 命令面板 */
  section('命令面板 · 搜索 / 键盘 / 覆盖层互斥');
  await reset();
  await go('overview');
  await test('Ctrl+K 打开面板，空状态下列出 9 页面 + 6 操作', async () => {
    await js('__t.key("document", { key: "k", ctrlKey: true })');
    await waitFor('__t.count(".palette-wrap .palette") === 1', 2000);
    eq(await js('__t.count(".palette-item")'), 15, '面板条目数');
    const labels = await js('__t.texts(".palette-item > span:not(.pi-sub)")');
    assert(labels.includes('前往 节点') && labels.includes('全部节点测速') && labels.includes('导入节点') && labels.includes('新建场景'), '包含页面与操作');
    eq(await js('__t.q(".palette-item").classList.contains("active")'), true, '首项高亮');
  });

  await test('面板搜索过滤与键盘执行（↓ + Enter）', async () => {
    await js('__t.set("#pal-input", "节点")');
    await sleep(100);
    eq(await js('__t.count(".palette-item")'), 3, '搜索「节点」命中 3 项');
    await js('__t.key("#pal-input", { key: "ArrowDown" })');
    await js('__t.key("#pal-input", { key: "Enter" })');
    await waitFor('__t.count(".palette-wrap") === 0', 2000);
    await waitFor('location.hash === "#/nodes"', 2500);
    await toastHas('浏览器预览不发起真实 TCP 测速');
  });

  await test('Esc 关闭面板；操作「新建场景」打开抽屉且面板自动关闭', async () => {
    await js('__t.key("document", { key: "k", ctrlKey: true })');
    await waitFor('__t.count(".palette-wrap") === 1', 2000);
    await js('__t.key("#pal-input", { key: "Escape" })');
    await waitFor('__t.count(".palette-wrap") === 0', 2000);
    await js('__t.key("document", { key: "k", ctrlKey: true })');
    await waitFor('__t.count(".palette-wrap") === 1', 2000);
    await js('__t.set("#pal-input", "新建场景")');
    await sleep(100);
    await js('__t.click(".palette-item")');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1 && __t.count(".palette-wrap") === 0', 2500);
    /* 再按 Ctrl+K 打开面板时，抽屉应被关闭（覆盖层互斥） */
    await js('__t.key("document", { key: "k", ctrlKey: true })');
    await waitFor('__t.count(".palette-wrap") === 1 && __t.count(".drawer-wrap") === 0', 2500);
    await js('__t.key("#pal-input", { key: "Escape" })');
    await waitFor('__t.count(".palette-wrap") === 0', 2000);
  });

  await test('面板操作「导入节点」「切换主题」「打开日志」可用', async () => {
    await js('__t.key("document", { key: "k", ctrlKey: true })');
    await waitFor('__t.count(".palette-wrap") === 1', 2000);
    await js('__t.set("#pal-input", "导入节点")');
    await sleep(100);
    await js('__t.click(".palette-item")');
    await waitFor('__t.count(".overlay #imp-text") === 1 && __t.count(".palette-wrap") === 0', 2500);
    await js('__t.key("document", { key: "Escape" })');
    await waitFor('__t.count(".overlay") === 0', 2000);
    await js('__t.key("document", { key: "k", ctrlKey: true })');
    await waitFor('__t.count(".palette-wrap") === 1', 2000);
    await js('__t.set("#pal-input", "切换深浅色主题")');
    await sleep(100);
    await js('__t.click(".palette-item")');
    await sleep(160);
    eq(await js('document.documentElement.dataset.theme'), 'light', '面板切换主题');
    await js('__t.click("#tbTheme")');
    await sleep(160);
    await js('__t.key("document", { key: "k", ctrlKey: true })');
    await waitFor('__t.count(".palette-wrap") === 1', 2000);
    await js('__t.set("#pal-input", "打开日志")');
    await sleep(100);
    await js('__t.click(".palette-item")');
    await waitFor('location.hash === "#/logs"', 2500);
  });

  await test('面板列出场景动作（启动「只代理游戏」）', async () => {
    await seedState({ nodes: NODES, scenes: SCENES });
    await js('__t.key("document", { key: "k", ctrlKey: true })');
    await waitFor('__t.count(".palette-wrap") === 1', 2000);
    await js('__t.set("#pal-input", "只代理")');
    await sleep(100);
    eq(await js('__t.texts(".palette-item > span:not(.pi-sub)")'), ['启动「只代理游戏」'], '场景动作');
    await js('__t.key("#pal-input", { key: "Escape" })');
    await waitFor('__t.count(".palette-wrap") === 0', 2000);
  });

  /* ---------------------------------------------------------------- 首次向导 */
  section('首次向导 · 三步流程 / 指定进程');
  await reset();
  await navigate(BASE + '?open=wizard');
  await waitFor('__t.count(".overlay .wiz-steps") === 1', 3000);
  await test('第 1 步：三种加速模式可选，默认进程模式', async () => {
    eq(await js('__t.count(".wiz-opt")'), 3, '模式选项数');
    eq(await js('__t.q(".wiz-opt.active").dataset.type'), 'process', '默认进程模式');
    includes(await js('__t.text(".wiz-opt.active")'), '只代理指定进程', '进程模式说明');
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-text") === 1', 2000);
  });

  await test('第 2 步：文本框为空（无预填示例），可跳过', async () => {
    eq(await js('__t.val("#wiz-text")'), '', '文本框为空');
    eq(await js('__t.count("[data-act=\\"sample\\"]")'), 0, '无示例按钮');
    assert(!(await js('__t.text(".modal")')).includes('示例节点'), '不应出现示例节点文案');
    includes(await js('__t.text("[data-act=\\"next\\"]")'), '跳过', '无节点时可跳过');
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-name") === 1', 2000);
  });

  await test('第 3 步无节点：提示先导入、完成按钮禁用、进程输入存在', async () => {
    includes(await js('__t.text(".modal")'), '还没有可用的加速节点', '无节点提示');
    eq(await js('__t.q("[data-act=\\"finish\\"]").disabled'), true, '完成按钮禁用');
    eq(await js('__t.count("#wiz-proc")'), 1, '进程模式显示进程输入');
    eq(await js('__t.val("#wiz-name")'), '', '名称不预填假场景名');
  });

  await test('返回第 2 步导入 2 条链接 → 第 3 步填写进程并创建场景', async () => {
    await js('__t.click("[data-act=\\"back\\"]")');
    await waitFor('__t.count("#wiz-text") === 1', 2000);
    const two = LINKS.split('\n').slice(0, 2).join('\n');
    await js(`__t.set('#wiz-text', ${JSON.stringify(two)})`);
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count("#wiz-text") === 1 && __t.text(".modal").includes("本次已导入 2 个")', 4000);
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-node") === 1', 2000);
    eq(await js('__t.count("#wiz-node option")'), 2, '节点下拉 2 项');
    await js('__t.set("#wiz-name", "向导进程场景")');
    await js('__t.set("#wiz-proc", "game.exe, Launcher.exe")');
    await js('__t.click("[data-act=\\"finish\\"]")');
    await waitFor('__t.count(".overlay") === 0 && location.hash === "#/scenes"', 3000);
    await toastHas('场景「向导进程场景」已创建');
    const s = await state();
    const sc = s.scenes.find((x) => x.name === '向导进程场景');
    eq(sc.modeIds, ['process/Custom'], '模式为指定进程');
    eq(sc.processes, ['game.exe', 'Launcher.exe'], '目标进程');
    eq(sc.pinned, true, '默认固定托盘');
    includes(await js('__t.text(".scene-card .badge")'), '进程 · game.exe / Launcher.exe', '卡片徽章');
    await sleep(700);
  });

  await test('向导第 2 步：粘贴 Base64 订阅内容同样可导入（与导入弹窗同一套解析）', async () => {
    await navigate(BASE + '?open=wizard');
    await waitFor('__t.count(".overlay .wiz-steps") === 1', 3000);
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-text") === 1', 2000);
    includes(await js('__t.text(".modal")'), '订阅地址', '向导说明含订阅地址');
    await js(`__t.set('#wiz-text', ${JSON.stringify(SUB_B64)})`);
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.text(".modal").includes("本次已导入 4 个")', 4000);
    const s = await state();
    eq(s.nodes.slice(0, 4).map((n) => n.cc), ['US', 'US', 'US', 'SG'], '向导导入并识别地区码');
    await js('__t.key("document", { key: "Escape" })');
    await waitFor('__t.count(".overlay") === 0', 2000);
  });

  await test('向导进程模式留空 → 回退「全局进程」，processes 为空', async () => {
    await navigate(BASE + '?open=wizard');
    await waitFor('__t.count(".overlay .wiz-steps") === 1', 3000);
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-text") === 1', 2000);
    includes(await js('__t.text("[data-act=\\"next\\"]")'), '下一步', '已有节点时显示下一步');
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-name") === 1', 2000);
    await js('__t.set("#wiz-name", "向导全局场景")');
    await js('__t.click("[data-act=\\"finish\\"]")');
    await waitFor('__t.count(".overlay") === 0 && location.hash === "#/scenes"', 3000);
    const s = await state();
    const sc = s.scenes.find((x) => x.name === '向导全局场景');
    eq(sc.modeIds, ['process/Global'], '回退全局进程');
    eq(sc.processes, [], '无目标进程');
    await sleep(700);
  });

  await test('向导 TUN 模式：不显示进程输入，创建 TUN 场景', async () => {
    await navigate(BASE + '?open=wizard');
    await waitFor('__t.count(".overlay .wiz-steps") === 1', 3000);
    await js('__t.click(".wiz-opt[data-type=\\"tun\\"]")');
    await sleep(60);
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-text") === 1', 2000);
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-name") === 1', 2000);
    eq(await js('__t.count("#wiz-proc")'), 0, 'TUN 模式无进程输入');
    await js('__t.set("#wiz-name", "向导TUN场景")');
    await js('__t.click("[data-act=\\"finish\\"]")');
    await waitFor('__t.count(".overlay") === 0 && location.hash === "#/scenes"', 3000);
    const sc = (await state()).scenes.find((x) => x.name === '向导TUN场景');
    eq(sc.modeIds, ['tun/Global TUN'], 'TUN 模式');
    eq(sc.processes, [], '无进程');
    await sleep(700);
  });

  await test('向导：空名称被拦截、Esc 与遮罩关闭', async () => {
    await navigate(BASE + '?open=wizard');
    await waitFor('__t.count(".overlay .wiz-steps") === 1', 3000);
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-text") === 1', 2000);
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-name") === 1', 2000);
    await js('__t.click("[data-act=\\"finish\\"]")');
    await toastHas('请填写场景名称');
    eq(await js('__t.count(".overlay")'), 1, '未关闭');
    await js('__t.key("document", { key: "Escape" })');
    await waitFor('__t.count(".overlay") === 0', 2000);
    await navigate(BASE + '?open=wizard');
    await waitFor('__t.count(".overlay .wiz-steps") === 1', 3000);
    await js('__t.mousedown(".overlay")');
    await waitFor('__t.count(".overlay") === 0', 2000);
  });

  /* ---------------------------------------------------------------- 迁移与深链 */
  section('旧演示数据清理 · 深链参数');
  await test('升级迁移：丢弃 0.1.x 的 demo 节点、关联场景与旧日志', async () => {
    await navigate(BASE);
    const legacy = {
      nodes: [
        { id: 'demo-1', name: '假节点', protocol: 'vless', address: 'x.netch.run', port: 443, group: '示例', cc: 'JP', latency: 42, udp: true, demo: true },
        { id: 'real-1', name: '真实节点', protocol: 'trojan', address: 'real.example.com', port: 443, group: '导入节点', cc: 'SG', latency: null, udp: false },
      ],
      scenes: [
        { id: 'sc-demo', name: '示例场景', nodeId: 'demo-1', modeIds: ['process/Global'], processes: [], icon: 'zap', hotkey: '', pinned: true, lastUsed: '从未使用' },
        { id: 'sc-real', name: '真实场景', nodeId: 'real-1', modeIds: ['process/Custom'], icon: 'zap', hotkey: '', pinned: false, lastUsed: '从未使用' },
      ],
      settings: {}, logs: [{ ts: '00:00:00', level: 'info', source: 'app', msg: '旧的伪造日志' }],
    };
    await js(`localStorage.setItem('netch-next-state', ${JSON.stringify(JSON.stringify(legacy))})`);
    await navigate(BASE);
    const s = await state();
    eq(s.nodes.map((n) => n.id), ['real-1'], '仅保留真实节点');
    eq(s.scenes.map((x) => x.id), ['sc-real'], '丢弃引用 demo 节点的场景');
    eq(s.scenes[0].processes, [], '旧场景补齐 processes 字段');
    eq(s.logs.length, 1, '旧日志不保留');
    assert(!s.logs[0].msg.includes('旧的伪造日志'), '旧伪造日志已清除');
    eq(await js('__t.count(".scene-tile")'), 1, '总览仅 1 个真实场景');
  });

  await test('旧版自动命名迁移：去掉节点前缀，保留模式名', async () => {
    await seedState({ nodes: [{ ...NODES[0] }], scenes: [{ id: 'sc-old-name', name: NODES[0].name + ' · 网页代理', nodeId: NODES[0].id, modeIds: ['web/Local Proxy Only'], processes: [], hotkey: '', icon: 'globe', pinned: false, lastUsed: '从未使用' }] });
    const st = await state();
    eq(st.scenes[0].name, '网页代理 · 仅本地端口', '旧版节点前缀命名改为模式名');
    /* a user-custom name that merely starts with the node name must be left untouched */
    await seedState({ nodes: [{ ...NODES[0] }], scenes: [{ id: 'sc-custom', name: NODES[0].name + ' · 我的自定义名字', nodeId: NODES[0].id, modeIds: ['web/Local Proxy Only'], processes: [], hotkey: '', icon: 'globe', pinned: false, lastUsed: '从未使用' }] });
    eq((await state()).scenes[0].name, NODES[0].name + ' · 我的自定义名字', '自定义名称不被改写');
  });

  await test('深链：?open=palette / editor / import 自动打开对应覆盖层', async () => {
    await navigate(BASE + '?open=palette');
    await waitFor('__t.count(".palette-wrap .palette") === 1', 3000);
    await navigate(BASE + '?open=editor');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 3000);
    await navigate(BASE + '?open=import');
    await waitFor('__t.count(".overlay #imp-text") === 1', 3000);
  });

  await test('深链：?page=logs 跳转到日志页', async () => {
    await navigate(BASE + '?page=logs');
    await waitFor('location.hash === "#/logs" && __t.text(".tb-title") === "日志"', 3000);
  });

  /* ---------------------------------------------------------------- 截图 */
  section('关键界面截图');
  await test('生成截图（空状态 / 运行态 / 场景编辑器 / 导入 / 设置）', async () => {
    await reset();
    await go('overview');
    await sleep(900);
    await shot('01-overview-empty');
    await go('scenes');
    await sleep(500);
    await shot('04-scenes-empty');
    await go('downloads');
    await sleep(500);
    await shot('15-downloads-empty');
    await go('nodes');
    await sleep(500);
    await shot('07-nodes-empty');

    /* 导入节点 */
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count("#imp-text") === 1', 2000);
    await js(`__t.set('#imp-text', ${JSON.stringify(LINKS)})`);
    await js('__t.click("[data-act=\\"parse\\"]")');
    await waitFor('__t.count("#imp-preview .ip-row") === 3', 3000);
    await sleep(300);
    await shot('06-import-modal');
    await js('__t.click("[data-act=\\"confirm\\"]")');
    await waitFor('__t.count(".overlay") === 0 && __t.count("tr[data-node]") === 3', 4000);
    await sleep(400);
    await shot('08-nodes');

    /* Base64 订阅内容预览 */
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count("#imp-text") === 1', 2000);
    await js(`__t.set('#imp-text', ${JSON.stringify(SUB_B64)})`);
    await js('__t.click("[data-act=\\"parse\\"]")');
    await waitFor('__t.count("#imp-preview .ip-row") === 4', 3000);
    await sleep(300);
    await shot('06b-import-subscription');
    await js('__t.click(".modal [data-close]")');
    await waitFor('__t.count(".overlay") === 0', 2000);

    /* 新建场景：指定进程 */
    await go('scenes');
    await js('__t.click("[data-act=\\"new\\"]")');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 2000);
    await js('__t.set("#sc-name", "只代理游戏")');
    await js('__t.click("[data-mode=\\"process/Custom\\"]")');
    await sleep(60);
    await js('__t.set("#sc-proc-input", "TslGame.exe")');
    await js('__t.click("[data-act=\\"add-proc\\"]")');
    await js('__t.set("#sc-proc-input", "Launcher.exe")');
    await js('__t.click("[data-act=\\"add-proc\\"]")');
    await sleep(300);
    await shot('05-scene-editor-process');
    await js('__t.click("[data-act=\\"save\\"]")');
    await waitFor('__t.count(".scene-card") === 1', 2500);
    await js('__t.click("[data-act=\\"new\\"]")');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 2000);
    await js('__t.set("#sc-name", "全局进程")');
    await js('__t.click("[data-mode=\\"process/Global\\"]")');
    await sleep(60);
    await js('__t.click("[data-act=\\"save\\"]")');
    await waitFor('__t.count(".scene-card") === 2', 2500);
    await cardAct('只代理游戏', 'pin');
    await sleep(450);
    await shot('17-scenes-list');

    /* 运行态总览 */
    await go('overview');
    await js('__t.click(".hero-cta [data-act=\\"power\\"]")');
    await waitUntil(async () => (await state()).engine.phase === 'running', 8000);
    await sleep(1400);
    await shot('02-overview-running');
    await go('connections');
    await sleep(500);
    await shot('16-connections-running');
    await go('overview');
    await js('__t.click(".hero-cta [data-act=\\"power\\"]")');
    await waitUntil(async () => (await state()).engine.phase === 'idle', 6000);

    await go('modes');
    await sleep(500);
    await shot('09-modes');
    await go('logs');
    await sleep(400);
    await shot('10-logs');
    await go('settings');
    await js('__t.click("[data-act=\\"nat\\"]")');
    await waitFor('__t.count(".nat-result") === 1', 4000);
    await js(`__t.q('.nat-result').scrollIntoView({ block: 'center' })`);
    await sleep(500);
    await shot('11-settings-nat');
    await go('about');
    await sleep(600);
    await shot('19-about');
    await go('settings');
    await go('about');
    await sleep(600);
    await shot('19-about');
    await go('settings');
    await go('about');
    await sleep(600);
    await shot('19-about');
    await go('settings');
    await js('__t.click("[data-theme-set=\\"light\\"]")');
    await sleep(900);
    await shot('12-settings-light');
    await go('overview');
    await sleep(1000);
    await shot('03-overview-light');
    await js('__t.click("#tbTheme")');
    await sleep(300);
    await go('overview');
    await js('__t.key("document", { key: "k", ctrlKey: true })');
    await waitFor('__t.count(".palette-wrap") === 1', 2000);
    await sleep(400);
    await shot('13-palette');
    await js('__t.key("#pal-input", { key: "Escape" })');

    /* 向导 */
    await reset();
    await navigate(BASE + '?open=wizard');
    await waitFor('__t.count(".overlay .wiz-steps") === 1', 3000);
    await sleep(400);
    await shot('14-wizard-step1');
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-text") === 1', 2000);
    await js(`__t.set('#wiz-text', ${JSON.stringify(LINKS)})`);
    await js('__t.click("[data-act=\\"import\\"]")');
    await waitFor('__t.count("#wiz-text") === 1 && __t.text(".modal").includes("本次已导入 3 个")', 4000);
    await js('__t.click("[data-act=\\"next\\"]")');
    await waitFor('__t.count("#wiz-proc") === 1', 2000);
    await js('__t.set("#wiz-name", "只代理游戏")');
    await js('__t.set("#wiz-proc", "TslGame.exe")');
    await sleep(300);
    await shot('18-wizard-step3-process');
    await js('__t.key("document", { key: "Escape" })');
    await waitFor('__t.count(".overlay") === 0', 2000);
  });

  /* -------------------------------------------------------------- 错误汇总 */
  section('控制台 / 未捕获异常');
  await test('全程无 console.error / 未捕获异常', async () => {
    assert(consoleErrors.length === 0, '捕获到 ' + consoleErrors.length + ' 条：\n' + consoleErrors.slice(0, 12).join('\n'));
  });

} catch (e) {
  failed++;
  console.error('\n\x1b[31m测试运行中断：\x1b[0m', e && e.stack ? e.stack : e);
} finally {
  try { await send('Browser.close'); } catch { /* ignore */ }
  try { child.kill(); } catch { /* ignore */ }
}

/* ==================================================================== report */
const passed = results.filter((r) => r.ok).length;
const total = results.length;
console.log('\n' + '─'.repeat(64));
console.log(`结果：\x1b[32m${passed} 通过\x1b[0m / ${failed ? `\x1b[31m${failed} 失败\x1b[0m` : '0 失败'} / 共 ${total} 项，用时 ${((Date.now() - started) / 1000).toFixed(1)}s`);
if (failed) {
  console.log('\n失败明细：');
  for (const r of results.filter((x) => !x.ok)) console.log(`  ✗ ${r.name}\n      ${r.error}`);
}
if (consoleErrors.length) {
  console.log(`\n控制台错误（${consoleErrors.length}）：`);
  for (const e of consoleErrors.slice(0, 20)) console.log('  • ' + e);
}
writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ when: new Date().toISOString(), url: BASE, passed, failed, total, results, consoleErrors }, null, 2));
console.log(`\n报告：${path.join(OUT, 'report.json')}${SHOTS ? '  · 截图：' + OUT : ''}`);
process.exit(failed ? 1 : 0);
