/* Downloads — component overview. Online download / update is not wired yet, so this page
   says so plainly. Components shipped inside the installer are reported from the live
   environment self-check (never hard-coded as installed). */
import { icon } from '../icons.js';
import { PLANNED_COMPONENTS } from '../data.js';
import { esc } from '../ui.js';
import { pageHead } from './_shared.js';

function statusOf(comp, checks) {
  if (!comp.check) return { cls: '', label: '未内置' };
  const chk = checks.find((c) => c.id === comp.check);
  if (!chk) return { cls: '', label: '未知' };
  if (chk.ok) return { cls: 'badge-ok', label: '已就绪' };
  const d = chk.detail || '';
  if (d.includes('未检测')) return { cls: '', label: '未检测' };
  if (d.includes('未安装')) return { cls: 'badge-warn', label: '未安装' };
  return { cls: 'badge-warn', label: '未找到' };
}

export default {
  html(s) {
    const checks = (s.env && s.env.checks) || [];
    const ready = PLANNED_COMPONENTS.filter((c) => statusOf(c, checks).label === '已就绪').length;
    return `
      ${pageHead('下载与更新', '核心、转发组件与规则数据：随安装包提供的组件由环境自检确认是否就绪；在线下载与更新尚未接入。')}
      <section class="card empty dl-empty">
        <div class="empty-ico">${icon('box', 26)}</div>
        <h3>尚未接入在线下载与更新</h3>
        <p>核心与驱动已随安装包提供，是否就绪以下方状态与「运行环境自检」为准；缺失时如实标注，不伪造版本号与下载进度。在线下载与版本更新将在接入真实内核后提供。</p>
      </section>
      <section class="card dl-card">
        <div class="card-head card-pad" style="margin-bottom:0;padding-bottom:10px">
          <div class="card-title">${icon('database', 16)}内置与计划组件</div>
          <span class="card-hint">${PLANNED_COMPONENTS.length} 项 · 已就绪 ${ready} 项 · 在线更新尚未接入</span>
        </div>
        <div class="dl-plan">
          ${PLANNED_COMPONENTS.map((c) => {
    const st = statusOf(c, checks);
    return `<div class="dl-plan-row">
            <span class="dl-ico">${icon(c.icon, 16)}</span>
            <div class="dl-main"><div class="dl-name">${esc(c.name)}</div><div class="dl-desc">${esc(c.role)}</div></div>
            <span class="badge ${st.cls}">${esc(st.label)}</span>
          </div>`;
  }).join('')}
        </div>
      </section>`;
  },
};
