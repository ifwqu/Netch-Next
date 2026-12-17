/* UI helpers — escaping, toasts, modals, sparklines */

import { icon } from './icons.js';

export const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const pad2 = (n) => String(n).padStart(2, '0');

/* ---------------- Toasts ---------------- */
export function toast(msg, type = 'ok') {
  let host = document.querySelector('.toasts');
  if (!host) {
    host = document.createElement('div');
    host.className = 'toasts';
    document.body.appendChild(host);
  }
  const ic = { ok: 'check-circle', warn: 'alert', danger: 'x-circle', info: 'info' }[type] || 'info';
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon(ic, 16)}<span>${esc(msg)}</span>`;
  host.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 220); }, 2600);
}

/* ---------------- Overlays ---------------- */
let activeOverlay = null;
let activeCloser = null;

/* Close every overlay flavour (modal / drawer / palette) so they never stack. */
export function closeOverlay() {
  if (activeOverlay) { activeOverlay.remove(); activeOverlay = null; }
  document.querySelectorAll('.overlay, .drawer-wrap, .palette-wrap').forEach((n) => n.remove());
  activeCloser = null;
  document.dispatchEvent(new CustomEvent('overlay:closed'));
}

/* Esc closes the currently registered overlay (only one may be registered at a time). */
export function setOverlayCloser(fn) { activeCloser = fn; }
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && activeCloser) {
    const fn = activeCloser;
    activeCloser = null;
    e.preventDefault();
    e.stopPropagation();
    fn();
  }
}, true);

export function openOverlay(innerHtml, { onMount, onClose, className = '' } = {}) {
  closeOverlay();
  const wrap = document.createElement('div');
  wrap.className = className || 'overlay';
  wrap.innerHTML = innerHtml;
  const dismiss = () => { closeOverlay(); onClose && onClose(); };
  wrap.addEventListener('mousedown', (e) => {
    if (e.target === wrap) dismiss();
  });
  document.body.appendChild(wrap);
  activeOverlay = wrap;
  activeCloser = dismiss;
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', dismiss));
  onMount && onMount(wrap);
  return wrap;
}

export function openModal(html, opts = {}) {
  return openOverlay(html, opts);
}

export function confirmDialog({ title, message, confirmText = '确认', danger = false }) {
  return new Promise((resolve) => {
    openModal(`
      <div class="modal" style="width:min(420px,100%)">
        <div class="modal-head">
          <div><h2>${esc(title)}</h2><p>${esc(message)}</p></div>
        </div>
        <div class="modal-foot">
          <button class="btn btn-ghost" data-act="cancel">取消</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-volt'}" data-act="ok">${esc(confirmText)}</button>
        </div>
      </div>`, {
      onMount(wrap) {
        wrap.querySelector('[data-act="cancel"]').addEventListener('click', () => { closeOverlay(); resolve(false); });
        wrap.querySelector('[data-act="ok"]').addEventListener('click', () => { closeOverlay(); resolve(true); });
      },
      onClose: () => resolve(false),
    });
  });
}

/* ---------------- Sparkline ---------------- */
function smoothPath(pts) {
  if (!pts.length) return '';
  if (pts.length === 1) return `M ${pts[0][0]} ${pts[0][1]}`;
  let d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    d += ` Q ${x1.toFixed(2)} ${y1.toFixed(2)} ${((x1 + x2) / 2).toFixed(2)} ${((y1 + y2) / 2).toFixed(2)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last[0].toFixed(2)} ${last[1].toFixed(2)}`;
  return d;
}

export function sparkPath(series, w, h, pad = 3, forcedMax = null) {
  const vals = series.length ? series : [0, 0];
  const max = forcedMax != null ? forcedMax : Math.max(1, ...vals) * 1.15;
  const min = 0;
  const n = vals.length;
  const pts = vals.map((v, i) => [
    pad + (i / (n - 1)) * (w - pad * 2),
    h - pad - ((clamp(v, min, max) - min) / (max - min)) * (h - pad * 2),
  ]);
  return { line: smoothPath(pts), pts, max };
}

export function areaChart(series, { w = 320, h = 80, color = 'var(--cyan)', id = 'ac', forcedMax = null } = {}) {
  const { line, pts } = sparkPath(series, w, h, 4, forcedMax);
  const area = `${line} L ${pts[pts.length - 1][0].toFixed(2)} ${h} L ${pts[0][0].toFixed(2)} ${h} Z`;
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity=".34"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <path d="${area}" fill="url(#${id})"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

/* ---------------- Misc ---------------- */
export function timeAgoLabel(s) { return s || '从未使用'; }

export function debounce(fn, ms = 120) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).catch(() => {});
  const ta = document.createElement('textarea');
  ta.value = text; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove();
  return Promise.resolve();
}
