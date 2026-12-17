/* Connections — live process connections polled from the mihomo REST API every second.
   The browser preview has no core, so it shows the honest demo label instead of rows. */
import { icon } from '../icons.js';
import { bridge } from '../bridge.js';
import { store, toggleScene } from '../store.js';
import { esc } from '../ui.js';
import { pageHead, fmtSpeed, connProc, connTime, connDur, connKindBadge } from './_shared.js';

const isMock = bridge.isMock;

let q = '';
let ruleFilter = 'all';

const RULES = { all: '全部', proxy: '代理', direct: '直连', reject: '拦截' };

function mapped(s) {
  if (isMock) return [];
  return (s.connections || []).map((c) => ({
    id: c.id || `${c.host}:${c.port}`,
    time: connTime(c.start),
    proc: connProc(c),
    sub: Array.isArray(c.chains) && c.chains.length ? c.chains.join(' → ') : '',
    target: `${c.host || ''}${c.port ? ':' + c.port : ''}`,
    proto: String(c.network || 'tcp').toUpperCase(),
    rule: c.kind || 'direct',
    up: fmtSpeed(c.upSpeed),
    down: fmtSpeed(c.downSpeed),
    latency: null,
    dur: connDur(c.start),
  }));
}

function filtered(all) {
  return all.filter((c) => {
    const okRule = ruleFilter === 'all' || c.rule === ruleFilter;
    const text = `${c.proc} ${c.target} ${c.proto}`.toLowerCase();
    return okRule && (!q || text.includes(q.toLowerCase()));
  });
}

function mbText(mb) {
  const n = Number(mb) || 0;
  if (n >= 1) return n.toFixed(1) + ' MB/s';
  return Math.round(n * 1024) + ' KB/s';
}

function summaryHtml(s, all) {
  const hits = { proxy: 0, direct: 0, reject: 0 };
  all.forEach((c) => { if (hits[c.rule] != null) hits[c.rule] += 1; });
  const t = s.telemetry || { down: 0, up: 0 };
  return `<div class="conn-stat"><span class="cs-ico" style="background:var(--volt-soft);color:var(--accent-text)">${icon('activity', 14)}</span><div><div class="cl">活动连接</div><div class="cv">${all.length}<small>条</small></div></div></div>
      <div class="conn-stat"><span class="cs-ico" style="background:var(--cyan-soft);color:var(--cyan)">${icon('arrow-down', 14)}</span><div><div class="cl">实时下行</div><div class="cv">${mbText(t.down)}</div></div></div>
      <div class="conn-stat"><span class="cs-ico" style="background:var(--volt-soft);color:var(--accent-text)">${icon('arrow-up', 14)}</span><div><div class="cl">实时上行</div><div class="cv">${mbText(t.up)}</div></div></div>
      <div class="conn-stat"><span class="cs-ico" style="background:var(--ok-soft);color:var(--ok)">${icon('route', 14)}</span><div><div class="cl">规则命中</div><div class="cv" style="font-size:12px">代理 ${hits.proxy} · 直连 ${hits.direct} · 拦截 ${hits.reject}</div></div></div>`;
}

function rowsHtml(all, rows, running) {
  if (rows.length) {
    return rows.map((c) => `<tr>
        <td class="mono t3" style="font-size:11px">${esc(c.time)}</td>
        <td><div class="proc-cell"><span class="proc-ava" style="background:var(--volt-soft);color:var(--accent-text)">${esc((c.proc || '?').slice(0, 1).toUpperCase())}</span><div><div class="pn">${esc(c.proc)}</div><div class="pp">${esc(c.sub || '')}</div></div></div></td>
        <td class="mono" style="font-size:11.5px;max-width:240px"><div class="truncate" title="${esc(c.target)}">${esc(c.target)}</div></td>
        <td><span class="badge badge-outline">${esc(c.proto)}</span></td>
        <td>${connKindBadge(c.rule)}</td>
        <td class="mono t2" style="white-space:nowrap">${esc(c.up)}</td>
        <td class="mono" style="white-space:nowrap;color:var(--cyan)">${esc(c.down)}</td>
        <td><span class="lat lat-none" style="font-size:11.5px">—</span></td>
        <td class="mono t3" style="font-size:11px">${esc(c.dur)}</td>
      </tr>`).join('');
  }
  let emptyMsg;
  if (all.length === 0) {
    if (isMock) {
      emptyMsg = `<div class="empty" style="padding:30px 0"><div class="empty-ico">${icon('activity', 24)}</div><h3>演示引擎不采集真实连接</h3><p>当前引擎只模拟启停状态，未接管系统流量。接入真实内核后，这里会显示每条连接的进程、目标、规则与速率。</p></div>`;
    } else if (running) {
      emptyMsg = `<div class="empty" style="padding:30px 0"><div class="empty-ico">${icon('activity', 24)}</div><h3>暂无活动连接</h3><p>核心 mihomo 正在运行，每秒从 /connections 刷新；有流量经过时会立即显示在这里。</p></div>`;
    } else {
      emptyMsg = `<div class="empty" style="padding:30px 0"><div class="empty-ico">${icon('activity', 24)}</div><h3>加速未开始</h3><p>启动场景后这里会显示实时连接。</p></div>`;
    }
  } else {
    emptyMsg = `<div class="empty" style="padding:30px 0"><div class="empty-ico">${icon('search', 24)}</div><h3>没有匹配的连接</h3><p>调整搜索关键词或规则筛选。</p></div>`;
  }
  return `<tr><td colspan="9">${emptyMsg}</td></tr>`;
}

export default {
  html(s) {
    const running = s.engine.phase === 'running';
    const all = mapped(s);
    const rows = filtered(all);

    const summary = `<div class="conn-summary stagger" data-live="conn-summary">${summaryHtml(s, all)}</div>`;

    if (!running) {
      const hasScene = s.scenes.length > 0;
      return `
        ${pageHead('连接', '进程模式下实时展示每条连接的进程、目标、命中规则与速率，支持按进程与目标 IP 热调规则。', `<span class="badge badge-lg">待机</span>`)}
        ${summary}
        <section class="card conn-card">
          <div class="empty conn-empty">
            <div class="radar"><span class="rc"></span><span class="rc r2"></span><span class="rc r3"></span><span class="rs"></span><span class="rd"></span></div>
            <h3>加速未开始，雷达正在待命</h3>
            <p>启动一个场景后，这里会显示进程连接、命中规则与上下行速率；数据每秒从核心的实时接口刷新。</p>
            ${hasScene
    ? `<button class="btn btn-volt" data-act="start-first">${icon('power', 15)}启动场景</button>`
    : `<button class="btn btn-volt" data-act="go-scenes">${icon('plus', 15)}先去创建一个场景</button>`}
          </div>
        </section>`;
    }

    return `
      ${pageHead('连接', '进程模式下实时展示每条连接的进程、目标、命中规则与速率，支持按进程与目标 IP 热调规则。', isMock ? `<span class="badge badge-warn badge-lg">演示引擎 · 无真实连接</span>` : `<span class="badge badge-ok badge-lg">${icon('activity', 12)}${all.length} 条活动连接 · 实时</span>`)}
      ${summary}
      <section class="card conn-card">
        <div class="conn-toolbar">
          <div class="search">${icon('search', 15)}<input class="input" id="conn-search" placeholder="搜索进程、目标主机或端口…" value="${esc(q)}" /></div>
          <div class="chip-row">
            ${Object.entries(RULES).map(([k, label]) => `<button class="chip ${ruleFilter === k ? 'active' : ''}" data-rule="${k}">${label} <span class="count">${k === 'all' ? all.length : all.filter((c) => c.rule === k).length}</span></button>`).join('')}
          </div>
          <div class="grow"></div>
          <span class="tag-mono">${isMock ? 'ETW 直连观测 · 未接入' : '数据源：mihomo /connections · 每秒刷新'}</span>
        </div>
        <div class="nodes-table-wrap">
          <table class="tbl conn-table" style="min-width:940px">
            <thead><tr><th>时间</th><th>进程 / 链路</th><th>目标</th><th>协议</th><th>规则</th><th>上行</th><th>下行</th><th>延迟</th><th>持续</th></tr></thead>
            <tbody id="conn-body">${rowsHtml(all, rows, running)}</tbody>
          </table>
        </div>
      </section>`;
  },

  mount(el) {
    const rerender = () => window.__rerender && window.__rerender();
    const search = el.querySelector('#conn-search');
    const applySearch = () => { q = search.value; rerender(); };
    search?.addEventListener('input', (e) => { if (!e.isComposing) applySearch(); });
    search?.addEventListener('compositionend', applySearch);
    el.querySelectorAll('[data-rule]').forEach((b) => b.addEventListener('click', () => { ruleFilter = b.dataset.rule; rerender(); }));
    el.querySelector('[data-act="start-first"]')?.addEventListener('click', () => {
      const s = store.state;
      const sc = s.scenes.find((x) => x.pinned) || s.scenes[0];
      if (sc) toggleScene(sc.id);
    });
    el.querySelector('[data-act="go-scenes"]')?.addEventListener('click', () => { location.hash = '#/scenes'; });
  },

  /* Telemetry ticks refresh the table in place so the search box keeps focus. */
  patch(el, s) {
    if (isMock) return true;
    const running = s.engine.phase === 'running';
    const all = mapped(s);
    const sig = `${s.engine.phase}|${q}|${ruleFilter}|${all.map((c) => c.id).join(',')}|${s.logs.length}`;
    if (el.dataset.connSig !== sig) { el.dataset.connSig = sig; return false; }
    const tbody = el.querySelector('#conn-body');
    if (tbody) tbody.innerHTML = rowsHtml(all, filtered(all), running);
    const sum = el.querySelector('[data-live="conn-summary"]');
    if (sum) sum.innerHTML = summaryHtml(s, all);
    el.querySelectorAll('[data-rule]').forEach((b) => {
      const k = b.dataset.rule;
      const n = k === 'all' ? all.length : all.filter((c) => c.rule === k).length;
      const c = b.querySelector('.count');
      if (c) c.textContent = String(n);
    });
    return true;
  },
};
