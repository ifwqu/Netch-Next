/* Nodes — radar table + import */
import { icon } from '../icons.js';
import { flagOf } from '../data.js';
import { store, pingNode, pingAll, deleteNode, commitImport, previewImport, isSubscriptionUrl, addLog, updateSubscription, deleteSubscription, subHost } from '../store.js';
import { esc, closeOverlay, confirmDialog, toast, setOverlayCloser } from '../ui.js';
import { latHtml, pageHead } from './_shared.js';

let q = '';
let group = '全部';
let sort = 'default';

function visibleNodes(s) {
  let list = s.nodes.filter((n) => {
    const okG = group === '全部' || n.group === group;
    const text = `${n.name} ${n.address} ${n.protocol} ${n.group}`.toLowerCase();
    return okG && (!q || text.includes(q.toLowerCase()));
  });
  if (sort === 'lat-asc') list = [...list].sort((a, b) => (a.latency ?? 9999) - (b.latency ?? 9999));
  if (sort === 'lat-desc') list = [...list].sort((a, b) => (b.latency ?? -1) - (a.latency ?? -1));
  if (sort === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  return list;
}

export default {
  html(s) {
    const nodes = s.nodes;
    const ok = nodes.filter((n) => n.latency != null).length;
    const down = nodes.length - ok;
    const avg = ok ? Math.round(nodes.filter((n) => n.latency != null).reduce((a, n) => a + n.latency, 0) / ok) : 0;
    const groups = ['全部', ...Array.from(new Set(nodes.map((n) => n.group)))];
    const subs = s.subscriptions || [];
    const list = visibleNodes(s);
    const anyPinging = nodes.some((n) => n._pinging);
    const sortIcon = sort === 'lat-asc' ? '↑' : sort === 'lat-desc' ? '↓' : '';

    const subCards = subs.map((sub) => {
      const cnt = nodes.filter((n) => n.subId === sub.id).length;
      const when = sub.updatedAt ? new Date(sub.updatedAt).toTimeString().slice(0, 5) : '—';
      const active = group === sub.name;
      return `<div class="card sub-card ${active ? 'active' : ''}" data-sub-card="${esc(sub.id)}">
        <button class="sub-main" data-sub-filter="${esc(sub.name)}" title="${active ? '点击显示全部节点' : '只看该订阅的节点'}">
          <span class="sub-ico">${icon('wifi', 15)}</span>
          <span class="grow"><span class="sub-name">${esc(sub.name)}</span><span class="sub-meta">${cnt} 个节点 · 更新于 ${esc(when)} · ${esc(subHost(sub.url))}</span></span>
        </button>
        <button class="btn btn-sm btn-ghost" data-sub-update="${esc(sub.id)}" title="重新拉取该订阅并同步节点">${icon('refresh', 13)}更新</button>
        <button class="btn btn-sm btn-icon btn-ghost" data-sub-del="${esc(sub.id)}" title="删除订阅">${icon('trash', 14)}</button>
      </div>`;
    }).join('');

    const rows = list.map((n) => `<tr data-node="${n.id}">
        <td>
          <div class="n-cell">
            <span class="flag">${flagOf(n.cc)}</span>
            <div class="n-main">
              <div class="n-name">${esc(n.name)}</div>
              <div class="n-sub"><span>${esc(n.group)}</span></div>
            </div>
          </div>
        </td>
        <td><span class="proto">${esc(n.protocol)}</span></td>
        <td><span class="n-addr">${esc(n.address)}:${n.port}</span></td>
        <td>${latHtml(n.latency, { node: n })}</td>
        <td>${n.udp ? '<span class="tr-flag"><span class="dot dot-ok"></span>UDP</span>' : '<span class="t3">—</span>'}</td>
        <td>
          <div class="row-actions">
            <button class="btn btn-icon ${n._pinging ? 'spin' : ''}" data-act="ping" title="测速">${icon('refresh', 14)}</button>
            <button class="btn btn-icon" data-act="del" title="删除节点">${icon('trash', 14)}</button>
          </div>
        </td>
      </tr>`).join('');

    return `
      ${pageHead('节点', '导入分享链接、Base64 订阅内容或订阅地址（vless / vmess / trojan / ss / ssr / hysteria2 / tuic / socks5）。延迟由 Rust 核心发起真实 TCP 握手测量，hysteria2 / tuic 走 UDP/QUIC 不参与 TCP 测速；浏览器预览不测速。',
    `<button class="btn btn-ghost" data-act="import">${icon('download', 15)}导入节点</button><button class="btn btn-volt" data-act="ping-all" ${anyPinging || !nodes.length ? 'disabled' : ''} title="${!nodes.length ? '还没有节点' : '对全部 TCP 节点发起真实测速'}">${icon('refresh', 15)}${anyPinging ? '测速中…' : '全部测速'}</button>`)}
      <div class="kpi-row stagger">
        <div class="card kpi volt"><span class="kpi-ico">${icon('server', 17)}</span><div><div class="kl">节点总数</div><div class="kv">${nodes.length}<small>个</small></div></div></div>
        <div class="card kpi ok"><span class="kpi-ico">${icon('check-circle', 17)}</span><div><div class="kl">可用节点</div><div class="kv">${ok}<small>个</small></div></div></div>
        <div class="card kpi warn"><span class="kpi-ico">${icon('alert', 17)}</span><div><div class="kl">超时 / 未测 / 不适用</div><div class="kv">${down}<small>个</small></div></div></div>
        <div class="card kpi cyan"><span class="kpi-ico">${icon('activity', 17)}</span><div><div class="kl">平均延迟</div><div class="kv">${avg}<small>ms</small></div></div></div>
      </div>
      ${subs.length ? `<div class="sub-list">${subCards}</div>` : ''}
      <section class="card nodes-card">
        <div class="nodes-toolbar">
          <div class="search">${icon('search', 15)}<input class="input" id="nodes-search" placeholder="搜索节点、地址或协议…" value="${esc(q)}" /></div>
          <div class="chip-row">${groups.map((g) => `<button class="chip ${group === g ? 'active' : ''}" data-group="${esc(g)}">${esc(g)}</button>`).join('')}</div>
          <div class="grow"></div>
          <div class="seg">
            <button class="${sort === 'default' ? 'active' : ''}" data-sort="default">默认</button>
            <button class="${sort === 'lat-asc' ? 'active' : ''}" data-sort="lat-asc">延迟最低</button>
            <button class="${sort === 'name' ? 'active' : ''}" data-sort="name">名称</button>
          </div>
        </div>
        <div class="nodes-table-wrap">
          <table class="tbl nodes-table">
            <thead><tr>
              <th>节点</th><th>协议</th><th>地址</th>
              <th class="sortable" data-sort="lat-asc">延迟 <span style="color:var(--accent-text)">${sortIcon}</span></th>
              <th>UDP</th><th style="text-align:right">操作</th>
            </tr></thead>
            <tbody>${rows || (nodes.length
      ? `<tr><td colspan="6"><div class="empty" style="padding:34px 0"><div class="empty-ico">${icon('search', 24)}</div><h3>没有匹配的节点</h3><p>换个关键词，或清空筛选条件。</p></div></td></tr>`
      : `<tr><td colspan="6"><div class="empty" style="padding:34px 0"><div class="empty-ico">${icon('globe', 24)}</div><h3>还没有节点</h3><p>导入你的第一条分享链接或订阅：点击右上角「导入节点」，粘贴 vless / vmess / trojan / ss / hysteria2 等链接，或 Base64 订阅内容，或直接填写订阅地址。</p><button class="btn btn-volt" data-act="import-empty">${icon('download', 15)}导入节点</button></div></td></tr>`)}</tbody>
          </table>
        </div>
        <div class="nodes-foot">
          <span>显示 ${list.length} / ${nodes.length} 个节点</span>
          <span>节点全部来自你导入的分享链接或订阅 · 延迟由 Rust 核心实测 TCP 握手（hysteria2 / tuic 不适用）</span>
        </div>
      </section>`;
  },

  mount(el) {
    const rerender = () => window.__rerender && window.__rerender();
    const search = el.querySelector('#nodes-search');
    /* rerender() replaces the input, so never do it mid-IME-composition (Chinese / Japanese input) */
    const applySearch = () => { q = search.value; rerender(); };
    search?.addEventListener('input', (e) => { if (!e.isComposing) applySearch(); });
    search?.addEventListener('compositionend', applySearch);
    el.querySelectorAll('[data-group]').forEach((b) => b.addEventListener('click', () => { group = b.dataset.group; rerender(); }));
    el.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => {
      const v = b.dataset.sort;
      if (v === 'lat-asc' && sort === 'lat-asc') sort = 'lat-desc';
      else sort = v;
      rerender();
    }));
    el.querySelector('[data-act="ping-all"]')?.addEventListener('click', () => pingAll());
    el.querySelectorAll('[data-sub-filter]').forEach((b) => b.addEventListener('click', () => {
      group = group === b.dataset.subFilter ? '全部' : b.dataset.subFilter;
      rerender();
    }));
    el.querySelectorAll('[data-sub-update]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.subUpdate;
      try {
        const r = await updateSubscription(id);
        toast(`订阅「${r.sub.name}」已更新：新增 ${r.added} · 更新 ${r.updated} · 移除 ${r.removed}`, 'ok');
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        addLog('error', 'import', `更新订阅失败：${msg}`);
        toast(`更新订阅失败：${msg}`, 'danger');
      }
    }));
    el.querySelectorAll('[data-sub-del]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.subDel;
      const sub = (store.state.subscriptions || []).find((x) => x.id === id);
      if (!sub) return;
      const cnt = store.state.nodes.filter((n) => n.subId === id).length;
      const ok = await confirmDialog({ title: `删除订阅「${sub.name}」？`, message: `将移除该订阅下的 ${cnt} 个节点，引用它们的场景会自动切换到其它节点；订阅地址本身不受影响。`, confirmText: '删除订阅', danger: true });
      if (!ok) return;
      if (group === sub.name) group = '全部';
      deleteSubscription(id);
      toast('订阅已删除', 'info');
    }));
    el.querySelectorAll('[data-act="import"], [data-act="import-empty"]').forEach((b) => b.addEventListener('click', openImportModal));
    el.querySelectorAll('tr[data-node]').forEach((tr) => {
      const id = tr.dataset.node;
      tr.querySelector('[data-act="ping"]')?.addEventListener('click', () => pingNode(id));
      tr.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
        const n = store.state.nodes.find((x) => x.id === id);
        const ok = await confirmDialog({ title: '删除节点？', message: `将移除「${n ? n.name : ''}」，引用它的场景会自动切换到其它节点。`, confirmText: '删除', danger: true });
        if (ok) { deleteNode(id); addLog('info', 'node', `已删除节点 ${n ? n.name : ''}`); toast('节点已删除', 'info'); }
      });
    });
  },
};

/* ---------------- Import modal ---------------- */
export function openImportModal() {
  const wrap = document.createElement('div');
  wrap.className = 'overlay';
  wrap.innerHTML = `
    <div class="modal wide">
      <div class="modal-head">
        <div><div class="eyebrow">IMPORT · 节点导入</div><h2>导入节点</h2><p>粘贴分享链接、Base64 订阅内容，或直接填写订阅地址；解析与拉取都在 Rust 侧完成。</p></div>
        <button class="btn btn-icon btn-ghost" data-close>${icon('x', 16)}</button>
      </div>
      <div class="modal-body">
        <div class="row-between">
          <span class="badge badge-volt badge-lg">分享链接 · Base64 订阅 · 订阅地址</span>
          <span class="tag-mono">每行一条链接 · 或粘贴订阅地址</span>
        </div>
        <div class="field" id="imp-sub-row" hidden>
          <label for="imp-sub-name">订阅名称 <span class="t3" style="font-weight:400">· 订阅地址会单独成组，可筛选、单独更新或删除</span></label>
          <input class="input" id="imp-sub-name" maxlength="28" placeholder="例如：主力机场" autocomplete="off" />
        </div>
        <textarea class="textarea import-area" id="imp-text" spellcheck="false" placeholder="vless://uuid@host:443?security=reality#US NODE A&#10;trojan://password@host:443#新加坡 · 节点&#10;或：https://example.com/sub?token=..."></textarea>
        <div class="help t3" style="font-size:11.5px">粘贴后自动解析，也可以直接点击「导入节点」。支持 vless / vmess / trojan / ss / ssr / hysteria2 / tuic / socks5 分享链接与 Base64 编码的订阅内容（每行一条链接）；填写 http(s) 订阅地址时由 Rust 后端拉取（带 Clash 客户端标识），不会在浏览器预览中联网。Clash / Mihomo YAML 配置暂不支持转换。解析只读取链接里的协议、地址、端口与备注名，不会联网验证节点是否可用。</div>
        <div class="import-preview hidden" id="imp-preview"></div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-ghost" data-close>取消</button>
        <button class="btn btn-ghost" data-act="parse" disabled>${icon('search', 15)}重新解析</button>
        <button class="btn btn-volt" data-act="confirm" disabled>${icon('check', 15)}导入节点</button>
      </div>
    </div>`;
  closeOverlay();
  document.body.appendChild(wrap);

  const ta = wrap.querySelector('#imp-text');
  const preview = wrap.querySelector('#imp-preview');
  const subRow = wrap.querySelector('#imp-sub-row');
  const subNameEl = wrap.querySelector('#imp-sub-name');
  const confirmBtn = wrap.querySelector('[data-act="confirm"]');
  const parseBtn = wrap.querySelector('[data-act="parse"]');
  let parsed = null;      // { kind: 'subscription' | 'links', res }
  let parsedFor = null;   // textarea snapshot that `parsed` belongs to
  let parseSeq = 0;
  let parseTimer = null;
  let parsing = false;
  let subNameTouched = false;
  subNameEl.addEventListener('input', () => { subNameTouched = subNameEl.value.trim().length > 0; });

  const close = () => { clearTimeout(parseTimer); wrap.remove(); document.dispatchEvent(new CustomEvent('overlay:closed')); };
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  setOverlayCloser(close);

  /* The primary button is only blocked by an empty box or an in-flight parse — never by the
     "you forgot to click 解析预览 first" trap. */
  const syncButtons = () => {
    const hasText = !!ta.value.trim();
    confirmBtn.disabled = !hasText || parsing;
    parseBtn.disabled = !hasText || parsing;
  };

  const renderPreview = (res, kindLabel) => {
    preview.classList.remove('hidden');
    if (res && res.clashYaml) {
      preview.innerHTML = `
        <div class="row-between"><span style="font-size:12px;font-weight:600">解析结果</span><span class="badge badge-warn">Clash YAML</span></div>
        <div class="t3" style="font-size:12px;line-height:1.6">检测到 Clash / Mihomo YAML 配置（proxies / proxy-groups）。当前版本暂不支持把 YAML 转成节点，请改用分享链接或 Base64 订阅内容。</div>`;
      return 0;
    }
    const nodes = (res && res.nodes) || [];
    const items = nodes.slice(0, 6).map((n) => `<div class="ip-row"><span class="proto">${esc(n.protocol)}</span><span class="grow truncate">${esc(n.name)}</span><span class="tag-mono">${esc(n.address)}:${n.port}</span></div>`).join('');
    const fmt = res && res.format === 'base64' ? '<span class="badge">Base64 订阅</span> ' : '';
    preview.innerHTML = `
      <div class="row-between"><span style="font-size:12px;font-weight:600">解析结果 <span class="t3" style="font-weight:400">· ${esc(kindLabel)}</span></span><span>${fmt}<span class="badge badge-ok">可导入 ${nodes.length}</span> ${res && res.ignored && res.ignored.length ? `<span class="badge badge-warn">忽略 ${res.ignored.length}</span>` : ''}</span></div>
      ${items || '<div class="t3" style="font-size:12px">没有解析到有效节点，请检查链接或订阅内容。</div>'}
      ${nodes.length > 6 ? `<div class="t3" style="font-size:11px">…以及另外 ${nodes.length - 6} 个节点</div>` : ''}`;
    return nodes.length;
  };

  const renderError = (msg, label = '拉取失败') => {
    preview.classList.remove('hidden');
    preview.innerHTML = `
      <div class="row-between"><span style="font-size:12px;font-weight:600">${esc(label)}</span><span class="badge badge-warn">未导入</span></div>
      <div class="t3" style="font-size:12px;line-height:1.6">${esc(msg)}</div>`;
  };

  /* Parse the textarea. `loud` = user-initiated (button click): show toasts and write a log line. */
  const doParse = async ({ loud = false } = {}) => {
    const text = ta.value.trim();
    if (!text) { parsed = null; parsedFor = null; syncButtons(); return 0; }
    const seq = ++parseSeq;
    parsing = true;
    parsed = null;
    parsedFor = null;
    syncButtons();
    const sub = isSubscriptionUrl(text);
    /* Subscription URLs become their own group: show a name field (defaults to the host). */
    subRow.hidden = !sub;
    if (sub && !subNameTouched) {
      const cur = (store.state.subscriptions || []).find((x) => x.url === text);
      subNameEl.value = cur ? cur.name : subHost(text);
    }
    preview.classList.remove('hidden');
    preview.innerHTML = `<div class="t3" style="font-size:12px">${sub ? '正在拉取订阅…' : '正在解析…'}</div>`;
    try {
      const pre = await previewImport(text);
      if (seq !== parseSeq) return 0;
      parsed = pre;
      parsedFor = text;
      const existed = sub && (store.state.subscriptions || []).some((x) => x.url === text);
      const n = renderPreview(pre.res, sub ? (existed ? '订阅地址 · 更新已有订阅' : '订阅地址 · 新订阅') : '粘贴内容');
      if (loud && n === 0) {
        if (pre.res && pre.res.clashYaml) toast('检测到 Clash / Mihomo YAML 配置，当前版本暂不支持转换', 'warn');
        else toast('没有解析到有效节点，请检查链接或订阅内容', 'warn');
      }
      return n;
    } catch (e) {
      if (seq !== parseSeq) return 0;
      parsed = null;
      parsedFor = null;
      const msg = e && e.message ? e.message : String(e);
      subRow.hidden = true;
      renderError(msg, sub ? '订阅拉取失败' : '解析失败');
      if (loud) {
        addLog('error', 'import', (sub ? '订阅拉取失败：' : '解析失败：') + msg);
        toast('解析失败：' + msg, 'danger');
      }
      return 0;
    } finally {
      if (seq === parseSeq) { parsing = false; syncButtons(); }
    }
  };

  /* Auto-parse shortly after typing / pasting so the preview is already there when the user
     reaches for the primary button. */
  ta.addEventListener('input', () => {
    clearTimeout(parseTimer);
    const text = ta.value.trim();
    if (!text) {
      parseSeq++;
      parsing = false;
      parsed = null;
      parsedFor = null;
      subRow.hidden = true;
      preview.classList.add('hidden');
      preview.innerHTML = '';
      syncButtons();
      return;
    }
    syncButtons();
    parseTimer = setTimeout(() => { doParse({ loud: false }); }, 550);
  });

  parseBtn.addEventListener('click', () => { clearTimeout(parseTimer); doParse({ loud: true }); });

  confirmBtn.addEventListener('click', async () => {
    clearTimeout(parseTimer);
    const text = ta.value.trim();
    if (!text) return;
    /* One click is enough: if the text has not been parsed yet (or changed since), parse now. */
    if (!parsed || parsedFor !== text) {
      const n = await doParse({ loud: true });
      if (!n) return;
    }
    if (!parsed || !parsed.res || !(parsed.res.nodes || []).length) return;
    const isSub = parsed.kind === 'subscription';
    const res = commitImport(parsed.res, { source: isSub ? 'subscription' : 'links', url: parsed.url || '', subName: isSub ? subNameEl.value.trim() : '' });
    if (isSub && res.existed) toast(`订阅「${res.sub ? res.sub.name : ''}」已更新：新增 ${res.added} · 更新 ${res.updated} · 移除 ${res.removed}`, 'ok');
    else if (isSub) toast(`已保存订阅「${res.sub ? res.sub.name : ''}」：${res.added} 个节点`, 'ok');
    else toast(`已导入 ${res.added} 个节点${res.ignored ? `，忽略 ${res.ignored} 行` : ''}`);
    close();
  });
  setTimeout(() => ta.focus(), 80);
}
