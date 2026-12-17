/* Settings — grouped preferences with sticky section nav */
import { icon } from '../icons.js';
import { store, setSetting, addLog } from '../store.js';
import { esc, toast } from '../ui.js';
import { pageHead } from './_shared.js';

let section = 'general';
let scrollLockUntil = 0; /* while a nav click is smooth-scrolling, ignore scroll-spy updates */

const SECTIONS = [
  { id: 'general', label: '通用', icon: 'sliders' },
  { id: 'appearance', label: '外观', icon: 'palette' },
  { id: 'engine', label: '引擎', icon: 'cpu' },
  { id: 'network', label: '网络与 DNS', icon: 'wifi' },
  { id: 'system', label: '系统集成', icon: 'monitor' },
  { id: 'maintenance', label: '维护', icon: 'settings' },
];

const sw = (s, key, label, desc) => `<div class="set-row">
    <div><div class="sl">${label}</div><div class="sd">${desc}</div></div>
    <div class="sc"><label class="switch"><input type="checkbox" data-set="${key}" ${s.settings[key] ? 'checked' : ''} /><i></i></label></div>
  </div>`;

const secHead = (ic, title, desc) => `<div class="set-section-head"><h2>${icon(ic, 16)}${title}</h2><p>${desc}</p></div>`;

export default {
  html(s) {
    const st = s.settings;
    const checks = (s.env && s.env.checks) || [];

    const bodies = {
      general: `${secHead('sliders', '通用', '启动行为、托盘与界面语言。')}
        ${sw(s, 'autoConnect', '启动即连', '打开 Netch Next 后自动启动上次使用的场景')}
        ${sw(s, 'minimizeToTray', '最小化到托盘', '最小化窗口时隐藏到通知区域，保持加速不中断')}
        ${sw(s, 'closeToTray', '关闭窗口时最小化到托盘', '点击关闭按钮仅隐藏窗口，从托盘菜单选择「退出」才会真正退出')}
        <div class="set-row">
          <div><div class="sl">界面语言</div><div class="sd">内置 7 种语言，并支持外置 i18n/ 词典覆盖。</div></div>
          <div class="sc"><div class="select-wrap"><select class="select" data-set="language">
            ${[['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['en-US', 'English'], ['ja-JP', '日本語'], ['ru-RU', 'Русский'], ['ar-SA', 'العربية'], ['fa-IR', 'فارسی']].map(([v, l]) => `<option value="${v}" ${st.language === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></div></div>
        </div>`,

      appearance: `${secHead('palette', '外观', '主题、强调色与动效。所有颜色来自 VOLT 设计令牌。')}
        <div class="theme-cards">
          ${[['dark', '墨夜 · 深色', 'tp-dark', 'moon'], ['light', '雪白 · 浅色', 'tp-light', 'sun'], ['auto', '跟随系统', 'tp-auto', 'monitor']].map(([v, label, cls, ic]) => `
            <button class="theme-card ${st.theme === v ? 'active' : ''}" data-theme-set="${v}">
              <div class="theme-prev ${cls}"><span class="tp-dock"></span><div class="tp-body"><span class="tp-bar"></span><span class="tp-card"><span class="tp-dot"></span></span></div></div>
              <div class="tl">${label}${icon('check-circle', 14)}</div>
            </button>`).join('')}
        </div>
        <div class="set-row">
          <div><div class="sl">强调色</div><div class="sd">橙红（默认，参考 FlClash）· 系统蓝 · 琥珀，用于主按钮、激活指示与遥测曲线。</div></div>
          <div class="sc"><div class="accent-row">
            ${[['volt', '橙红'], ['cyan', '系统蓝'], ['amber', '琥珀']].map(([v, l]) => `<button class="accent-dot ${v} ${(st.accent || 'volt') === v ? 'active' : ''}" data-accent-set="${v}" title="${l}"></button>`).join('')}
          </div></div>
        </div>
        <div class="set-row">
          <div><div class="sl">界面动效</div><div class="sd">精简模式会关闭脉冲、扫描与数字滚动动画，适合远程桌面或低配设备。</div></div>
          <div class="sc"><div class="seg">
            <button class="${st.motion !== 'reduced' ? 'active' : ''}" data-seg="motion" data-val="full">完整</button>
            <button class="${st.motion === 'reduced' ? 'active' : ''}" data-seg="motion" data-val="reduced">精简</button>
          </div></div>
        </div>`,

      engine: `${secHead('cpu', '引擎', '多核心调度与端口。按协议与传输特性自动选择最合适的核心。')}
        <div class="set-row">
          <div><div class="sl">默认核心</div><div class="sd">未命中协议特化规则时使用的代理核心；计划支持 Mihomo、sing-box 与 Xray-core（当前版本尚未接入核心）。</div></div>
          <div class="sc"><div class="select-wrap"><select class="select" data-set="defaultCore">
            ${[['mihomo', 'Mihomo（默认）'], ['sing-box', 'sing-box'], ['xray', 'Xray-core']].map(([v, l]) => `<option value="${v}" ${st.defaultCore === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></div></div>
        </div>
        ${sw(s, 'autoCore', '多核心自动调度', '按协议与传输特性在 Mihomo / sing-box / Xray-core 之间自动分流')}
        <div class="set-row">
          <div><div class="sl">本地混合端口</div><div class="sd">网页代理模式监听的 HTTP / SOCKS5 混合端口，默认 2080。</div></div>
          <div class="sc"><input class="input mono" id="set-mixed-port" type="number" min="1024" max="65535" data-set-num="mixedPort" value="${st.mixedPort}" /></div>
        </div>
        <div class="set-row">
          <div><div class="sl">自定义核心路径</div><div class="sd">可选：指定外部核心可执行文件，留空则使用内置核心。</div></div>
          <div class="sc"><input class="input mono" id="set-core-path" placeholder="C:\\path\\to\\core.exe" value="${esc(st.customCorePath || '')}" /></div>
        </div>`,

      network: `${secHead('wifi', '网络与 DNS', 'AioDNS、分流与共享模式。')}
        ${sw(s, 'aiodns', 'AioDNS 智能 DNS', 'TUN 模式下接管 DNS 解析，按国内域名表自动分流，避免 DNS 污染')}
        <div class="set-row">
          <div><div class="sl">AioDNS 传输方式</div><div class="sd">DoH / DoT 更抗污染，UDP / TCP 延迟更低。</div></div>
          <div class="sc"><div class="seg">
            ${['UDP', 'TCP', 'DoT', 'DoH'].map((m) => `<button class="${st.aiodnsMode === m ? 'active' : ''}" data-seg="aiodnsMode" data-val="${m}">${m}</button>`).join('')}
          </div></div>
        </div>
        <div class="set-row">
          <div><div class="sl">局域网共享（pcap2socks）</div><div class="sd">共享模式需要 Npcap（勾选 WinPcap 兼容模式）与 VC++ v14 x64 运行库。</div></div>
          <div class="sc">${checks.find((c) => c.id === 'npcap')?.ok ? '<span class="badge badge-ok badge-lg">Npcap 已就绪</span>' : '<span class="badge badge-warn badge-lg">Npcap 未就绪</span>'}</div>
        </div>
        <div class="set-row">
          <div>
            <div class="sl">UDP NAT 检测</div>
            <div class="sd">通过 STUN 探测外网映射地址与 NAT 类型（Rust 实现，支持 RFC 5780 预设服务器）。</div>
            ${s.nat ? `<div class="nat-result"><span class="badge ${s.nat.ok ? 'badge-ok' : 'badge-warn'} badge-lg">${icon(s.nat.ok ? 'check' : 'alert', 12)}${esc(s.nat.kind || (s.nat.ok ? '检测完成' : '未执行'))}</span>${s.nat.publicIp ? `<span class="tag-mono">${esc(s.nat.publicIp)}:${s.nat.publicPort || '—'}${s.nat.rttMs ? ` · ${s.nat.rttMs} ms` : ''}</span>` : ''}${s.nat.detail ? `<span class="t3 nat-detail">${esc(s.nat.detail)}</span>` : ''}</div>` : ''}
          </div>
          <div class="sc"><button class="btn btn-sm btn-soft" data-act="nat">${icon('radio', 13)}开始检测</button></div>
        </div>`,

      system: `${secHead('monitor', '系统集成', '开机自启、系统代理与运行环境自检。')}
        ${sw(s, 'launchAtLogin', '开机自启', '登录 Windows 后自动启动 Netch Next 并最小化到托盘')}
        ${sw(s, 'systemProxy', '网页代理 · 系统代理', '网页代理模式启动时自动设置 WinINet 系统代理（PAC / 全局）')}
        ${sw(s, 'hotkeysEnabled', '全局快捷键', '允许场景快捷键在任意窗口下触发启动 / 停止')}
        <div class="set-row">
          <div><div class="sl">权限</div><div class="sd">进程模式与 TUN 模式需要管理员权限加载内核驱动。</div></div>
          <div class="sc">${s.env && s.env.elevated ? `<span class="badge badge-ok badge-lg">${icon('shield', 12)}已提升</span>` : '<span class="badge badge-warn badge-lg">未提升</span>'}</div>
        </div>
        <div class="set-row" style="display:block">
          <div style="margin-bottom:8px"><div class="sl">运行环境自检</div><div class="sd">启动时自动探测内置核心、驱动与系统服务。</div></div>
          <div class="health-list" style="background:var(--surface-2);border:1px solid var(--line);border-radius:12px;padding:6px 12px">
            ${checks.map((c) => `<div class="health-row ${c.ok ? 'ok' : 'warn'}" style="height:26px"><span class="dot ${c.ok ? 'dot-ok' : 'dot-warn'}"></span><span class="hn">${esc(c.label)}</span><span class="hv">${esc(c.detail)}</span></div>`).join('') || '<div class="t3" style="font-size:12px;padding:6px 0">自检结果将在连接后端后显示</div>'}
          </div>
        </div>`,

      maintenance: `${secHead('settings', '维护', '配置目录、首次向导与版本更新。')}
        <div class="set-row">
          <div><div class="sl">配置目录</div><div class="sd selectable mono" style="font-size:11px">${esc((s.app && s.app.configDir) || '—')}</div></div>
          <div class="sc"><button class="btn btn-sm btn-ghost" data-act="open-dir">${icon('folder', 13)}打开</button></div>
        </div>
        <div class="set-row">
          <div><div class="sl">首次使用向导</div><div class="sd">重新选择加速模式、导入节点并创建第一个场景。</div></div>
          <div class="sc"><button class="btn btn-sm btn-soft" data-act="wizard">${icon('rocket', 13)}重新打开向导</button></div>
        </div>
        <div class="set-row">
          <div><div class="sl">版本</div><div class="sd">Netch Next v${esc((s.app && s.app.version) || '0.4.12')} · Tauri 2 · Rust</div></div>
          <div class="sc"><button class="btn btn-sm btn-ghost" data-act="check-update">${icon('refresh', 13)}检查更新</button></div>
        </div>`,
    };

    return `
      ${pageHead('设置', '所有偏好即时生效并写入本地配置；修改会自动保存，无需确认按钮。')}
      <div class="settings-layout">
        <nav class="set-nav" id="set-nav">
          ${SECTIONS.map((x) => `<button class="${section === x.id ? 'active' : ''}" data-section="${x.id}">${icon(x.icon, 15)}${x.label}</button>`).join('')}
        </nav>
        <div class="set-content">
          ${SECTIONS.map((x) => `<section class="card set-section" id="sec-${x.id}">${bodies[x.id]}</section>`).join('')}
        </div>
      </div>`;
  },

  onScroll(stage) {
    if (Date.now() < scrollLockUntil) return;
    const el = stage.firstElementChild;
    if (!el || !el.querySelector('#set-nav')) return;
    const tops = SECTIONS.map((x) => { const n = el.querySelector('#sec-' + x.id); return { id: x.id, top: n ? n.offsetTop : 0 }; });
    let cur = tops[0].id;
    /* the last section is shorter than the viewport, so "scrolled to the bottom" must highlight it */
    if (stage.scrollTop > 0 && stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 4) {
      cur = tops[tops.length - 1].id;
    } else {
      const y = stage.scrollTop + 140;
      for (const t of tops) if (t.top <= y) cur = t.id;
    }
    if (cur !== section) { section = cur; setActiveNav(el, cur); }
  },

  mount(el) {
    const rerender = () => window.__rerender && window.__rerender();
    const stage = document.getElementById('stage');
    /* keep the nav highlight in sync with the real scroll position (also after page rerenders) */
    if (stage) {
      let cur = SECTIONS.reduce((acc, x) => { const n = el.querySelector('#sec-' + x.id); return n && n.offsetTop <= stage.scrollTop + 140 ? x.id : acc; }, SECTIONS[0].id);
      if (stage.scrollTop > 0 && stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 4) cur = SECTIONS[SECTIONS.length - 1].id;
      section = cur;
      setActiveNav(el, cur);
    }
    el.querySelectorAll('[data-section]').forEach((b) => b.addEventListener('click', () => {
      section = b.dataset.section;
      setActiveNav(el, section);
      scrollLockUntil = Date.now() + 700;
      const target = el.querySelector('#sec-' + section);
      if (target && stage) stage.scrollTo({ top: target.offsetTop - 16, behavior: 'smooth' });
    }));

    el.querySelectorAll('[data-set]').forEach((inp) => inp.addEventListener('change', () => {
      const key = inp.dataset.set;
      const val = inp.type === 'checkbox' ? inp.checked : inp.value;
      setSetting(key, val);
      addLog('info', 'settings', `设置 ${key} = ${val}`);
    }));
    el.querySelectorAll('[data-set-num]').forEach((inp) => inp.addEventListener('change', () => {
      const v = Math.max(1024, Math.min(65535, Number(inp.value) || 2080));
      inp.value = v;
      setSetting(inp.dataset.setNum, v);
    }));
    el.querySelector('#set-core-path')?.addEventListener('change', (e) => {
      setSetting('customCorePath', e.target.value.trim());
      toast('自定义核心路径已保存', 'ok');
    });

    el.querySelectorAll('[data-theme-set]').forEach((b) => b.addEventListener('click', () => {
      setSetting('theme', b.dataset.themeSet);
      addLog('info', 'settings', `主题切换为 ${b.dataset.themeSet}`);
    }));
    el.querySelectorAll('[data-accent-set]').forEach((b) => b.addEventListener('click', () => {
      setSetting('accent', b.dataset.accentSet);
    }));
    el.querySelectorAll('[data-seg]').forEach((b) => b.addEventListener('click', () => {
      setSetting(b.dataset.seg, b.dataset.val);
    }));

    el.querySelector('[data-act="nat"]')?.addEventListener('click', async () => {
      const btn = el.querySelector('[data-act="nat"]');
      btn.disabled = true; btn.innerHTML = '检测中…';
      try {
        const r = await window.__bridge.natProbe();
        import('../store.js').then(({ update }) => { update((s) => { s.nat = r; }); });
        if (r.ok) {
          toast(`NAT 检测完成：${r.kind} · ${r.publicIp}:${r.publicPort} · ${r.rttMs} ms`, 'ok');
          addLog('ok', 'nat', `NAT 探测：外网 ${r.publicIp}:${r.publicPort} · ${r.kind} · RTT ${r.rttMs} ms`);
        } else {
          toast(`NAT 检测未执行：${r.detail || r.kind || '当前环境不支持'}`, 'warn');
          addLog('warn', 'nat', `NAT 检测未执行：${r.detail || r.kind || '当前环境不支持'}`);
        }
        btn.disabled = false; btn.innerHTML = `${icon('radio', 13)}开始检测`;
      } catch (e) {
        toast('NAT 检测失败：' + (e && e.message ? e.message : String(e)), 'danger');
        addLog('error', 'nat', 'NAT 检测失败：' + String(e));
        btn.disabled = false; btn.innerHTML = '开始检测';
      }
    });
    el.querySelector('[data-act="open-dir"]')?.addEventListener('click', () => window.__bridge.openPath((store.state.app || {}).configDir || ''));
    el.querySelector('[data-act="wizard"]')?.addEventListener('click', () => window.__openWizard && window.__openWizard());
    el.querySelector('[data-act="check-update"]')?.addEventListener('click', () => {
      import('../ui.js').then(({ toast }) => toast('当前版本 v' + ((store.state.app || {}).version || '0.4.12') + '（尚未接入更新服务器）', 'info'));
    });
  },
};

function setActiveNav(el, id) {
  el.querySelectorAll('[data-section]').forEach((b) => b.classList.toggle('active', b.dataset.section === id));
}
