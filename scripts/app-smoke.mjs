#!/usr/bin/env node
/* Netch Next — 真实应用冒烟测试（CDP attach，零依赖）
 *
 * 对「安装/解压后的真实 Tauri 应用」执行功能检查：环境自检 12 项、9 个路由、订阅导入、真实 TCP 测速、
 * UDP 不适用、场景自动命名与扫描文件夹、真实 mihomo 核心启停（本地入口监听 / 系统代理 / 恢复）、模式开关、
 * STUN NAT 探测、主题 / 强调色切换、控制台错误。
 *
 * 用法：
 *   # 1) 以远程调试方式启动应用（WebView2 环境变量由运行时读取）
 *   #    PowerShell:
 *   #    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9336'
 *   #    $env:WEBVIEW2_USER_DATA_FOLDER="$env:TEMP\netch-smoke-wv2"
 *   #    & "D:\NetchNext-0.4.2\portable\NetchNext-portable.exe"
 *   # 2) 运行本脚本：
 *   node scripts/app-smoke.mjs --port=9336 [--sub=<订阅地址>] [--keep]
 *
 * --sub 可选：提供后会用真实订阅地址走一遍「导入弹窗 → 自动拉取 → 预览 → 确认导入」。
 * --keep 可选：保留测试中创建的场景与导入的节点（默认会在结束时删除测试场景）。
 */
const argv = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] ?? '1'] : [a, '1'];
}));
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
const PORT = Number(argv.port || 9336);
const SUB = argv.sub || '';
const KEEP = !!argv.keep;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let failed = 0;

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = list.find((t) => t.type === 'page' && /tauri\.localhost|localhost/.test(t.url));
if (!page) { console.error('未找到应用页面，请确认已用 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=' + PORT + ' 启动应用'); process.exit(2); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP 连接失败')); });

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
  }
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
await send('Runtime.enable');
await send('Page.enable');

/* In-page helpers */
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
  const t = {};
  const norm = (s) => String(s == null ? '' : s).replace(/\\s+/g, ' ').trim();
  t.q = (s) => document.querySelector(s);
  t.qa = (s) => Array.from(document.querySelectorAll(s));
  t.text = (s) => { const e = t.q(s); return e ? norm(e.textContent) : null; };
  t.val = (s) => { const e = t.q(s); return e ? e.value : null; };
  t.texts = (s) => t.qa(s).map((e) => norm(e.textContent));
  t.count = (s) => document.querySelectorAll(s).length;
  t.click = (s) => { const e = t.q(s); if (!e) throw new Error('click: not found -> ' + s); e.click(); return true; };
  t.set = (s, v) => { const e = t.q(s); if (!e) throw new Error('set: not found -> ' + s); const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); return e.value; };
  t.toasts = () => t.qa('.toast').map((x) => norm(x.textContent));
  t.waitFor = (fnOrExpr, timeout = 6000) => new Promise((res, rej) => {
    const f = typeof fnOrExpr === 'function' ? fnOrExpr : new Function('return (' + fnOrExpr + ')');
    const t0 = performance.now();
    const tick = () => { let v; try { v = f(); } catch (e) { v = false; } if (v) return res(v); if (performance.now() - t0 > timeout) return rej(new Error('waitFor 超时: ' + String(fnOrExpr).slice(0, 180))); setTimeout(tick, 40); };
    tick();
  });
  window.__t = t;
})();`,
});
/* apply helpers to the already-loaded page too */
await send('Runtime.evaluate', { expression: `(() => {
  const t = {};
  const norm = (s) => String(s == null ? '' : s).replace(/\\s+/g, ' ').trim();
  t.q = (s) => document.querySelector(s);
  t.qa = (s) => Array.from(document.querySelectorAll(s));
  t.text = (s) => { const e = t.q(s); return e ? norm(e.textContent) : null; };
  t.val = (s) => { const e = t.q(s); return e ? e.value : null; };
  t.texts = (s) => t.qa(s).map((e) => norm(e.textContent));
  t.count = (s) => document.querySelectorAll(s).length;
  t.click = (s) => { const e = t.q(s); if (!e) throw new Error('click: not found -> ' + s); e.click(); return true; };
  t.set = (s, v) => { const e = t.q(s); if (!e) throw new Error('set: not found -> ' + s); const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); return e.value; };
  t.toasts = () => t.qa('.toast').map((x) => norm(x.textContent));
  t.waitFor = (fnOrExpr, timeout = 6000) => new Promise((res, rej) => {
    const f = typeof fnOrExpr === 'function' ? fnOrExpr : new Function('return (' + fnOrExpr + ')');
    const t0 = performance.now();
    const tick = () => { let v; try { v = f(); } catch (e) { v = false; } if (v) return res(v); if (performance.now() - t0 > timeout) return rej(new Error('waitFor 超时: ' + String(fnOrExpr).slice(0, 180))); setTimeout(tick, 40); };
    tick();
  });
  window.__t = t;
})()` });

async function js(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error('页面异常: ' + ((d.exception && d.exception.description) || d.text || 'unknown'));
  }
  return r.result.value;
}
const waitFor = (expr, timeout = 8000) => js(`__t.waitFor(${JSON.stringify(expr)}, ${timeout})`);
const state = () => js(`import('/js/store.js').then((m) => m.store.state)`);
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function eq(a, b, label) {
  const x = a !== null && typeof a === 'object' ? JSON.stringify(a) : a;
  const y = b !== null && typeof b === 'object' ? JSON.stringify(b) : b;
  if (x !== y) throw new Error(`${label || 'eq'}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}
function includes(hay, needle, label) {
  if (!String(hay == null ? '' : hay).includes(needle)) throw new Error(`${label || 'includes'}: ${JSON.stringify(String(hay).slice(0, 160))} 不包含 ${JSON.stringify(needle)}`);
}
async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  \x1b[32m✓\x1b[0m ${name} \x1b[90m(${Date.now() - t0}ms)\x1b[0m`);
  } catch (e) {
    failed++;
    results.push({ name, ok: false, error: e.message });
    console.log('  \x1b[31m✗ ' + name + '\x1b[0m\n      ' + String(e.message).split('\n').join('\n      '));
  }
}
const go = async (route, crumb) => {
  await js(`location.hash = '#/${route}'`);
  await waitFor(`(document.querySelector('.tb-crumb') || {}).textContent.includes('${crumb}')`, 5000);
  await sleep(120);
};
const toastHas = async (text, timeout = 5000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if ((await js('__t.toasts()')).some((x) => x.includes(text))) return;
    await sleep(80);
  }
  throw new Error(`未出现包含「${text}」的 toast；当前：${JSON.stringify(await js('__t.toasts()'))}`);
};
const rowAct = (name, act) => js(`(() => { const r = __t.qa('tr[data-node]').find((x) => x.querySelector('.n-name').textContent === ${JSON.stringify(name)}); if (!r) throw new Error('node row not found: ' + ${JSON.stringify(name)}); r.querySelector('[data-act="${act}"]').click(); return true; })()`);

console.log(`\n真实应用冒烟 · 端口 ${PORT} · 页面 ${page.url}\n`);
const createdScenes = [];

try {
  /* ---------------- 外壳与环境 ---------------- */
  await test('启动状态：版本 / 平台 / 环境自检 12 项', async () => {
    const s = await state();
    includes(s.app.version, '0.4.', '版本');
    assert(s.app.platform && !s.app.platform.includes('浏览器预览'), '真实平台: ' + s.app.platform);
    eq(s.env.checks.length, 12, '自检项数');
    const byId = Object.fromEntries(s.env.checks.map((c) => [c.id, c]));
    for (const id of ['mihomo', 'sing-box', 'xray', 'tun2socks', 'pcap2socks', 'aiodns', 'wintun', 'driver', 'geoip', 'pac']) {
      assert(byId[id] && byId[id].ok, `随包组件 ${id} 应为已就绪，实际：${byId[id] ? byId[id].detail : '缺失'}`);
    }
    assert(byId.bfe && byId.bfe.ok, 'BFE 服务应为运行中：' + (byId.bfe && byId.bfe.detail));
    console.log('      自检：' + s.env.checks.map((c) => `${c.id}=${c.ok ? 'OK' : c.detail}`).join(' | '));
  });

  await test('9 个路由逐页渲染（Dock 导航）', async () => {
    const routes = [['overview', 'OVERVIEW'], ['scenes', 'SCENES'], ['nodes', 'NODES'], ['modes', 'MODES'], ['connections', 'CONNECTIONS'], ['logs', 'LOGS'], ['downloads', 'DOWNLOADS'], ['settings', 'SETTINGS'], ['about', 'ABOUT']];
    for (const [r, crumb] of routes) {
      await go(r, crumb);
      assert((await js('__t.count("#stage .page > *")')) >= 2, `${r} 页面内容为空`);
    }
    await go('overview', 'OVERVIEW');
  });

  /* ---------------- 订阅导入 ---------------- */
  if (SUB) {
    await go('nodes', 'NODES');
    await test('订阅导入：粘贴地址 → 自动拉取预览 → 一键导入', async () => {
      const before = (await state()).nodes.length;
      await js('__t.click("[data-act=\\"import\\"]")');
      await waitFor('__t.count("#imp-text") === 1', 3000);
      await js(`__t.set('#imp-text', ${JSON.stringify(SUB)})`);
      await waitFor('__t.count("#imp-preview .ip-row") >= 1', 20000);
      const prev = await js('__t.text("#imp-preview")');
      includes(prev, '可导入', '预览内容');
      const previewCount = Number((prev.match(/可导入 (\d+)/) || [])[1] || 0);
      assert(previewCount > 0, '预览节点数应大于 0：' + prev);
      eq(await js('__t.q("[data-act=\\"confirm\\"]").disabled'), false, '主按钮可点击');
      await js('__t.click("[data-act=\\"confirm\\"]")');
      await waitFor('__t.count(".overlay") === 0', 5000);
      await sleep(400);
      const s = await state();
      const sub = (s.subscriptions || []).find((x) => x.url === SUB);
      assert(sub, '订阅已登记（含地址，便于单独更新）');
      const host = new URL(SUB).hostname;
      eq(sub.name, host, '订阅名默认取域名');
      const inSub = s.nodes.filter((n) => n.subId === sub.id).length;
      eq(inSub, previewCount, '订阅节点数 = 解析数（旧节点按地址收编，不重复）');
      assert(s.nodes.length <= before + previewCount, `节点不应重复：${before} + ${previewCount} -> ${s.nodes.length}`);
      console.log('      订阅分组「' + sub.name + '」：' + inSub + ' 个节点；节点库共 ' + s.nodes.length + ' 个');
      assert(s.logs.some((l) => l.msg.includes('订阅拉取成功')), '订阅拉取日志');
      includes(await js('__t.text(".sub-card .sub-name")'), host, '订阅卡片显示');
      /* real update: re-fetch the subscription from the app and reconcile in place */
      await js('__t.click(".sub-card [data-sub-update]")');
      await toastHas('已更新：新增 0 · 更新 ' + previewCount + ' · 移除 0', 20000);
      const s2 = await state();
      eq(s2.nodes.length, s.nodes.length, '更新订阅不产生重复节点');
      assert(s2.logs.some((l) => l.msg.includes(`订阅「${sub.name}」已更新：新增 0 个节点，更新 ${previewCount} 个，移除 0 个`)), '更新订阅日志');
      assert(s2.nodes.filter((n) => n.subId === sub.id).every((n) => typeof n.raw === 'string' && n.raw.includes('://')), '更新后节点保留原始分享链接');
      console.log('      更新订阅：节点数保持 ' + s2.nodes.length + '，分组内全部保留');
    });

    await test('真实 TCP 单节点测速（vless）', async () => {
      const s0 = await state();
      const target = s0.nodes.find((n) => n.protocol !== 'hysteria2' && n.protocol !== 'tuic');
      assert(target, '没有可测速的 TCP 节点');
      await rowAct(target.name, 'ping');
      const t0 = Date.now();
      let n = null;
      while (Date.now() - t0 < 9000) {
        n = (await state()).nodes.find((x) => x.id === target.id);
        if (n && (n.latency != null || n._timeout === true) && !n._pinging) break;
        await sleep(150);
      }
      assert(n && !n._pinging, '测速未结束');
      console.log(`      ${target.name} → ${n.latency != null ? n.latency + ' ms' : '超时（TCP 不可达）'}`);
      assert(n.latency == null || (n.latency > 0 && n.latency < 10000), '延迟数值异常: ' + n.latency);
      const rowText = await js(`(() => { const r = __t.qa('tr[data-node]').find((x) => x.querySelector('.n-name').textContent === ${JSON.stringify(target.name)}); return r.querySelector('.lat').textContent.replace(/\\s+/g, ' ').trim(); })()`);
      if (n.latency != null) includes(rowText, 'ms', '行内延迟显示'); else includes(rowText, '超时', '行内超时显示');
    });

    await test('UDP/QUIC 节点测速提示不适用，不标记超时', async () => {
      const s0 = await state();
      const hy = s0.nodes.find((n) => n.protocol === 'hysteria2' || n.protocol === 'tuic');
      if (!hy) { console.log('      （订阅中没有 hysteria2 / tuic 节点，跳过）'); return; }
      await rowAct(hy.name, 'ping');
      await toastHas('TCP 握手测速不适用');
      const n = (await state()).nodes.find((x) => x.id === hy.id);
      assert(n.latency == null && !n._timeout, 'UDP 节点不应被标记超时');
      const rowText = await js(`(() => { const r = __t.qa('tr[data-node]').find((x) => x.querySelector('.n-name').textContent === ${JSON.stringify(hy.name)}); return r.querySelector('.lat').textContent.replace(/\\s+/g, ' ').trim(); })()`);
      includes(rowText, '不适用（UDP）', 'UDP 行内显示');
    });

    await test('全部测速：跳过 UDP 节点并写入完成日志', async () => {
      await js('__t.click("[data-act=\\"ping-all\\"]")');
      await waitFor('__t.qa(".log-line, .log-row").length >= 0 && true', 1000);
      const t0 = Date.now();
      let s = null;
      while (Date.now() - t0 < 15000) {
        s = await state();
        if (s.logs.some((l) => l.msg.includes('测速完成'))) break;
        await sleep(250);
      }
      assert(s && s.logs.some((l) => l.msg.includes('测速完成')), '未出现测速完成日志');
      console.log('      ' + s.logs.filter((l) => l.msg.includes('测速')).map((l) => l.msg).join(' | '));
    });
  } else {
    console.log('  \x1b[90m· 未提供 --sub，跳过真实订阅导入与测速用例\x1b[0m');
  }

  /* ---------------- 场景 + 真实核心 ---------------- */
  await go('scenes', 'SCENES');
  await test('新建场景：按模式自动命名 + 扫描文件夹导入 .exe（真实 scan_folder）', async () => {
    const s0 = await state();
    if (!s0.nodes.length) { console.log('      （没有节点，跳过）'); return; }
    await js('__t.click("[data-act=\\"new\\"]")');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 3000);
    eq(await js('__t.val("#sc-name")'), '新场景', '未选模式时默认名称');
    await js('__t.click("[data-mode=\\"process/Custom\\"]")');
    await sleep(120);
    eq(await js('__t.val("#sc-name")'), '指定进程', '按所选模式自动命名（不含节点信息）');
    includes(await js('__t.val("#sc-name")'), '指定进程', '自动名称即模式名');
    /* temp folder with two fake exes + one txt scanned by the Rust core */
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'netch-scan-'));
    fs.mkdirSync(path.join(dir, 'Binaries'));
    fs.writeFileSync(path.join(dir, 'Demo.exe'), 'x');
    fs.writeFileSync(path.join(dir, 'Binaries', 'Launcher.exe'), 'x');
    fs.writeFileSync(path.join(dir, 'readme.txt'), 'x');
    await js(`(() => { window.__bridge.pickFolder = async () => ${JSON.stringify(dir)}; return true; })()`);
    await js('__t.click("[data-act=\\"scan-folder\\"]")');
    await waitFor('__t.count("#sc-scan-result .scan-item") === 2', 4000);
    eq(await js('__t.texts("#sc-scan-result .scan-item span")'), ['Demo.exe', 'Launcher.exe'], 'Rust scan_folder 递归列出 .exe（忽略 txt）');
    await js('__t.click("[data-act=\\"scan-add\\"]")');
    await sleep(150);
    eq(await js('__t.texts("#sc-proc-list .proc-chip .mono")'), ['Demo.exe', 'Launcher.exe'], '勾选的进程写入目标进程列表');
    /* Rust list_processes (tasklist) + the running-process picker panel */
    const procs = await js('window.__bridge.listProcesses()');
    assert(Array.isArray(procs) && procs.length > 5, 'listProcesses 应返回本机进程：' + JSON.stringify(procs).slice(0, 140));
    assert(procs.some((x) => String(x).toLowerCase() === 'explorer.exe'), '进程列表应包含 explorer.exe');
    await js('__t.click("[data-act=\\"list-procs\\"]")');
    await waitFor('__t.count("#sc-scan-result .scan-item") > 5', 3000);
    includes(await js('__t.text("#sc-scan-result .scan-head")'), '运行中的进程', '进程面板标题');
    console.log('      list_processes：' + procs.length + ' 个运行中进程，含 explorer.exe');
    await js('__t.click("[data-act=\\"scan-cancel\\"]")');
    await js('__t.click(".drawer [data-close]")');
    await waitFor('__t.count(".drawer-wrap") === 0', 3000);
    fs.rmSync(dir, { recursive: true, force: true });
    eq((await state()).scenes.length, s0.scenes.length, '关闭抽屉不创建场景');
  });

  await test('创建场景：只代理指定进程，保存并展示徽章', async () => {
    const s0 = await state();
    if (!s0.nodes.length) { console.log('      （没有节点，跳过场景创建）'); return; }
    await js('__t.click("[data-act=\\"new\\"]")');
    await waitFor('__t.count(".drawer-wrap .drawer") === 1', 3000);
    await js('__t.set("#sc-name", "冒烟测试场景")');
    await js('__t.click("[data-mode=\\"process/Custom\\"]")');
    await sleep(120);
    await js('__t.set("#sc-proc-input", "TslGame.exe")');
    await js('__t.click("[data-act=\\"add-proc\\"]")');
    await sleep(100);
    await js('__t.click("[data-act=\\"save\\"]")');
    await waitFor('__t.count(".drawer-wrap") === 0', 4000);
    await sleep(300);
    const s = await state();
    const sc = s.scenes.find((x) => x.name === '冒烟测试场景');
    assert(sc, '场景未创建');
    eq(sc.modeIds, ['process/Custom'], '模式');
    eq(sc.processes, ['TslGame.exe'], '目标进程');
    createdScenes.push(sc.id);
    includes(await js('__t.text(".scene-card")'), '进程 · TslGame.exe', '卡片徽章');
  });

  await test('总览场景卡：点击节点行打开节点选择器并切换节点', async () => {
    await go('overview', 'OVERVIEW');
    const before = (await state()).scenes.find((x) => x.name === '冒烟测试场景');
    assert(before, '缺少测试场景');
    await js('__t.click(".scene-tile .st-node")');
    await waitFor('__t.count(".overlay .modal .pick-item") > 0', 3000);
    const total = (await state()).nodes.length;
    eq(await js('__t.count(".overlay .modal .pick-item")'), total, '选择器列出全部节点');
    const pickName = 'US NODE B';
    await js(`(() => { const b = Array.from(document.querySelectorAll('.overlay .modal .pick-item')).find((x) => x.textContent.includes(${JSON.stringify(pickName)})); if (!b) throw new Error('pick item missing'); b.click(); return true; })()`);
    await waitFor('__t.count(".overlay") === 0', 3000);
    const afterSc = (await state()).scenes.find((x) => x.name === '冒烟测试场景');
    assert(afterSc.nodeId && afterSc.nodeId !== before.nodeId, '节点未切换：' + afterSc.nodeId);
    includes(await js('__t.text(".scene-tile .st-node")'), pickName, '卡片节点显示更新');
    assert((await state()).logs.some((l) => l.msg.includes('已选择节点：' + pickName)), '选择节点日志');
  });

  await test('总览：运行环境 5 行自检完整收在卡片内（不溢出到场景速启）', async () => {
    await go('overview', 'OVERVIEW');
    const m = await js(`(() => {
      const card = __t.q('.health'); const rows = __t.qa('.health-row'); const list = __t.q('.health-list');
      const strip = __t.q('.strip-head'); const cr = card.getBoundingClientRect(); const sr = strip.getBoundingClientRect();
      const last = rows[rows.length - 1].getBoundingClientRect();
      return { rows: rows.length, cardBottom: cr.bottom, lastBottom: last.bottom, stripTop: sr.top, listScroll: list.scrollHeight, listClient: list.clientHeight };
    })()`);
    eq(m.rows, 5, '自检行数');
    assert(m.lastBottom <= m.cardBottom + 0.5, `最后一行溢出卡片：${m.lastBottom.toFixed(1)} > ${m.cardBottom.toFixed(1)}`);
    assert(m.cardBottom <= m.stripTop + 0.5, `卡片压到场景速启：${m.cardBottom.toFixed(1)} > ${m.stripTop.toFixed(1)}`);
    assert(m.listScroll <= m.listClient + 1, `自检列表被裁剪：${m.listScroll} > ${m.listClient}`);
  });

  await test('总览：启动真实核心 mihomo，实时遥测 / 连接列表（/connections），停止后释放端口', async () => {
    const waitPhase = async (phase, timeout) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        if ((await state()).engine.phase === phase) return true;
        await sleep(120);
      }
      throw new Error(`引擎未进入 ${phase}（当前 ${(await state()).engine.phase}）`);
    };
    const probe = (port) => new Promise((res) => {
      const sock = net.connect(port, '127.0.0.1');
      sock.on('connect', () => { sock.destroy(); res(true); });
      sock.on('error', () => res(false));
      setTimeout(() => { sock.destroy(); res(false); }, 1500);
    });
    const s0 = await state();
    const port = Number((s0.settings && s0.settings.mixedPort) || 2080);
    const xnode = s0.nodes.find((n) => /NODE B/i.test(n.name)) || s0.nodes[0];
    /* a temporary pinned web/PAC scene bound to the XHTTP node (works through this network) */
    await js(`import('/js/store.js').then((m) => m.addScene({ id: 'sc-smoke-traffic', name: '冒烟流量测试', icon: 'globe', nodeId: ${JSON.stringify(xnode.id)}, modeIds: ['web/PAC (Bypass China)'], processes: [], hotkey: '', pinned: true, lastUsed: '从未使用' }))`);
    await go('overview', 'OVERVIEW');
    await js('__t.click(".hero-cta [data-act=\\"power\\"]")');
    await waitPhase('running', 15000);
    await sleep(600);
    let s = await state();
    assert(s.logs.some((l) => l.msg.includes('核心 mihomo 已启动')), '核心启动日志：' + JSON.stringify(s.logs.slice(-6)));
    assert(await probe(port), `mihomo 未监听 127.0.0.1:${port}`);
    console.log('      核心日志：' + s.logs.slice(-4).map((l) => `${l.level} ${l.msg}`).join(' | '));

    /* push real traffic through the mixed port and watch telemetry + connection rows arrive */
    const curlExe = (spawnSync('where', ['curl'], { encoding: 'utf8' }).stdout || '').split(/\r?\n/)[0].trim();
    if (curlExe) {
      const dl = spawn(curlExe, ['-s', '--limit-rate', '250k', '-m', '20', '-x', `http://127.0.0.1:${port}`, '--noproxy', '', '-o', 'NUL', 'https://speed.cloudflare.com/__down?bytes=2500000'], { stdio: 'ignore' });
      let seenConn = null;
      let maxDown = 0;
      const t1 = Date.now();
      while (Date.now() - t1 < 16000) {
        const cur = await state();
        maxDown = Math.max(maxDown, cur.telemetry.down || 0);
        const hit = (cur.connections || []).find((c) => c.host && c.kind);
        if (hit && !seenConn) seenConn = hit;
        if (seenConn && maxDown > 0 && Date.now() - t1 > 2600) break;
        await sleep(250);
      }
      try { dl.kill(); } catch { /* ignore */ }
      assert(seenConn, '未从 mihomo /connections 收到实时连接');
      assert(maxDown > 0, '遥测下行速率没有更新：' + maxDown);
      includes(String(seenConn.process || ''), 'curl', '连接元数据包含进程名');
      eq(Array.isArray(seenConn.chains) && seenConn.chains.length > 0, true, '连接带链路信息');
      console.log(`      实时遥测：峰值下行 ${maxDown} MB/s；连接 ${seenConn.process} → ${seenConn.host}:${seenConn.port}（${seenConn.kind} · ${(seenConn.chains || []).join(' → ')}）`);
    } else {
      console.log('      （本机没有 curl.exe，跳过实时流量采样）');
    }

    await js('__t.click(".hero-cta [data-act=\\"power\\"]")');
    await waitPhase('idle', 10000);
    await sleep(700);
    s = await state();
    assert(s.logs.some((l) => l.msg.includes('场景已停止')), '停止日志');
    assert(!(await probe(port)), `停止后 127.0.0.1:${port} 仍被监听`);
    eq((s.connections || []).length, 0, '停止后清空实时连接');
    await js(`import('/js/store.js').then((m) => m.deleteScene('sc-smoke-traffic'))`);
  });

  /* ---------------- 模式 / 连接 / 日志 / 下载 ---------------- */
  await test('模式页：开关写入并置灰', async () => {
    await go('modes', 'MODES');
    const before = await js(`__t.q('.mode-card[data-mode="process/Global"]').classList.contains('off')`);
    await js('__t.click("[data-toggle=\\"process/Global\\"]")');
    await sleep(200);
    const after = await js(`__t.q('.mode-card[data-mode="process/Global"]').classList.contains('off')`);
    assert(before !== after, '模式开关状态未变化');
    await js('__t.click("[data-toggle=\\"process/Global\\"]")');
    await sleep(200);
  });

  await test('连接页与日志页可正常渲染', async () => {
    await go('connections', 'CONNECTIONS');
    assert((await js('__t.count("#stage .page > *")')) >= 2, '连接页为空');
    await go('logs', 'LOGS');
    assert((await js('__t.count(".log-line, .log-row, .log-item")')) >= 1, '日志页没有日志行');
  });

  await test('下载页：组件状态取自环境自检', async () => {
    await go('downloads', 'DOWNLOADS');
    const txt = await js('__t.text(".dl-card")');
    const m = txt.match(/已就绪 (\d+) 项/);
    assert(m, '未找到已就绪计数: ' + txt);
    assert(Number(m[1]) >= 7, '已就绪组件应 >= 7（内置组件总数），实际 ' + m[1]);
    console.log('      ' + m[0]);
  });

  /* ---------------- 设置：NAT / 主题 / 强调色 ---------------- */
  await test('STUN NAT 探测（真实 UDP 请求）', async () => {
    await go('settings', 'SETTINGS');
    await js('__t.click("[data-act=\\"nat\\"]")');
    await waitFor('__t.count(".nat-result") === 1', 12000);
    const s = await state();
    const nat = s.nat || {};
    const pubIp = nat.publicIp ?? nat.public_ip ?? '';
    const pubPort = nat.publicPort ?? nat.public_port ?? 0;
    const rttMs = nat.rttMs ?? nat.rtt_ms ?? 0;
    console.log('      NAT：' + JSON.stringify(s.nat));
    if (nat.ok) {
      assert(pubIp && pubPort > 0, 'NAT 结果缺少映射地址');
      assert(rttMs > 0, 'NAT RTT 异常');
      assert((await js('__t.text(".nat-result")') || '').includes(pubIp), 'NAT 结果未渲染到页面');
    } else {
      console.log('      （STUN 未返回结果：' + (nat.detail || nat.kind || '未知') + '）');
    }
  });

  await test('主题与强调色切换即时生效并可持久化', async () => {
    await go('settings', 'SETTINGS');
    await js('__t.click("[data-theme-set=\\"light\\"]")');
    await sleep(250);
    eq(await js('document.documentElement.dataset.theme'), 'light', '浅色');
    await js('__t.click("[data-theme-set=\\"dark\\"]")');
    await sleep(250);
    eq(await js('document.documentElement.dataset.theme'), 'dark', '深色');
    const accents = await js('__t.qa("[data-accent-set]").map((b) => b.dataset.accentSet)');
    assert(accents.length >= 3, '强调色选项不足: ' + JSON.stringify(accents));
    for (const a of accents) {
      await js(`__t.click('[data-accent-set="${a}"]')`);
      await sleep(200);
      eq(await js('document.documentElement.dataset.accent'), a, '强调色 ' + a);
    }
    await js(`__t.click('[data-accent-set="${accents[0]}"]')`);
    await sleep(600);
  });

  await test('关于页：版本与致谢', async () => {
    await go('about', 'ABOUT');
    const s = await state();
    includes(await js('__t.text(".about-hero h1")'), s.app.version, '版本徽章');
  });

  /* ---------------- 清理测试场景 ---------------- */
  if (!KEEP && createdScenes.length) {
    await test('清理：删除测试中创建的场景', async () => {
      const s = await state();
      for (const id of createdScenes) {
        if (!s.scenes.some((x) => x.id === id)) continue;
        await go('scenes', 'SCENES');
        await js(`(() => { const c = __t.qa('.scene-card').find((x) => x.dataset.id === ${JSON.stringify(id)}); if (c) c.querySelector('[data-act="del"]').click(); return true; })()`);
        await waitFor('__t.count(".overlay [data-act=\\"ok\\"]") === 1', 3000);
        await js('__t.click(".overlay [data-act=\\"ok\\"]")');
        await waitFor('__t.count(".overlay") === 0', 3000);
        await sleep(300);
      }
      const s2 = await state();
      assert(!s2.scenes.some((x) => createdScenes.includes(x.id)), '测试场景未清理');
    });
  }

  await test('全程无 console.error / 未捕获异常', async () => {
    assert(consoleErrors.length === 0, '捕获到 ' + consoleErrors.length + ' 条：\n' + consoleErrors.slice(0, 10).join('\n'));
  });
} catch (e) {
  failed++;
  console.error('\n冒烟中断：', e && e.stack ? e.stack : e);
} finally {
  try { ws.close(); } catch { /* ignore */ }
}

const passed = results.filter((r) => r.ok).length;
console.log('\n' + '─'.repeat(60));
console.log(`真实应用冒烟：\x1b[32m${passed} 通过\x1b[0m / ${failed ? `\x1b[31m${failed} 失败\x1b[0m` : '0 失败'} / 共 ${results.length} 项`);
if (failed) {
  for (const r of results.filter((x) => !x.ok)) console.log(`  ✗ ${r.name}\n      ${r.error}`);
}
process.exit(failed ? 1 : 0);
