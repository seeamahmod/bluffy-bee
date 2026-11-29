/*
 * Bluffy Bee — hover inspector.
 *
 * Security notes
 * - Injected only on demand (activeTab). No network access, no eval, no remote code.
 * - UI lives in a CLOSED shadow root; the page cannot reach into it.
 * - Page data is only ever written with textContent / dataset / numeric CSSOM values,
 *   never parsed as HTML. Icons are built with createElementNS from constants.
 * - Styles use constructable stylesheets, so strict page CSPs don't break the UI.
 */
(() => {
  'use strict';
  if (globalThis.__bluffyBee) return;
  globalThis.__bluffyBee = true;

  const EXT = !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);
  const doc = document;

  // Overlay colours. Each one is explained in the tooltip legend.
  const C = { bounds: '#0D99FF', padding: '#9747FF', gutter: '#FF4FA3', margin: '#FFA629', distance: '#F24822' };
  const LEGEND = { bounds: 'Size', padding: 'Padding', gutter: 'Gutter / gap', margin: 'Margin', distance: 'Distance to parent' };

  // ---------------------------------------------------------------- state
  let active = false, pinned = false, mx = -1, my = -1, raf = 0;
  let cur = null, tipPos = null, host = null, root = null, layer = null, tip = null, toast = null, toastTimer = 0;
  let compact = false, focusRect = null, used = new Set(), dotted = new Set();

  // ---------------------------------------------------------------- helpers
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const r2 = (v) => Math.round(v * 100) / 100;
  const len = (v) => r2(v) + 'px';
  const pct = (v) => Math.round(num(v) * 100) + '%';
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const nz = (v) => Math.abs(v) >= 0.5;
  const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

  function splitTop(str) {
    const out = []; let depth = 0, start = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str[i];
      if (c === '(') depth++; else if (c === ')') depth--;
      else if (c === ',' && depth === 0) { out.push(str.slice(start, i).trim()); start = i + 1; }
    }
    const last = str.slice(start).trim(); if (last) out.push(last);
    return out;
  }
  function fnArgs(str, name) {
    const out = []; if (!str || str === 'none') return out;
    let i = 0; const key = name + '(';
    while ((i = str.indexOf(key, i)) !== -1) {
      if (i > 0 && /[a-z-]/i.test(str[i - 1])) { i += key.length; continue; }
      let depth = 1, j = i + key.length;
      for (; j < str.length && depth; j++) { if (str[j] === '(') depth++; else if (str[j] === ')') depth--; }
      out.push(str.slice(i + key.length, j - 1).trim()); i = j;
    }
    return out;
  }

  // ---- colours
  const colorCache = new Map(); let cctx = null;
  function parseColor(str) {
    if (!str) return null;
    if (colorCache.has(str)) return colorCache.get(str);
    let c = null;
    const m = str.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
    if (m) {
      const a = m[4] === undefined ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
      c = { r: +m[1], g: +m[2], b: +m[3], a };
    } else if (str === 'transparent') {
      c = { r: 0, g: 0, b: 0, a: 0 };
    } else {
      try {
        cctx = cctx || doc.createElement('canvas').getContext('2d', { willReadFrequently: true });
        cctx.clearRect(0, 0, 1, 1); cctx.fillStyle = '#000'; cctx.fillStyle = str; cctx.fillRect(0, 0, 1, 1);
        const d = cctx.getImageData(0, 0, 1, 1).data;
        c = { r: d[0], g: d[1], b: d[2], a: r2(d[3] / 255) };
      } catch { c = null; }
    }
    if (colorCache.size > 400) colorCache.clear();
    colorCache.set(str, c);
    return c;
  }
  const hex2 = (v) => Math.round(v).toString(16).padStart(2, '0');
  const hex = (c) => (hex2(c.r) + hex2(c.g) + hex2(c.b)).toUpperCase();
  const hexCopy = (c) => '#' + hex(c) + (c.a < 1 ? hex2(c.a * 255).toUpperCase() : '');
  const alphaPct = (c) => Math.round(c.a * 100) + '%';
  const rgbaCss = (c) => `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${c.a})`;
  const COLOR_RE = /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)|#[0-9a-f]{3,8}\b/i;

  // ---------------------------------------------------------------- DOM builders (textContent only)
  function h(tag, cls, text) {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }
  const copyable = (e, value) => { e.dataset.copy = String(value); e.classList.add('cp'); return e; };
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svg(children, size = 16) {
    const s = doc.createElementNS(SVGNS, 'svg');
    s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('fill', 'none');
    for (const [tag, attrs] of children) {
      const e = doc.createElementNS(SVGNS, tag);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      s.appendChild(e);
    }
    return s;
  }
  const st = (c, w = 1.1) => ({ stroke: c, 'stroke-width': w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  const P = (d, c = '#fff', w = 1.1) => ['path', { d, ...st(c, w) }];
  const dots = (pts, r = 0.8) => pts.map(([cx, cy, o]) => ['circle', { cx, cy, r, fill: '#fff', 'fill-opacity': o == null ? 1 : o }]);
  const grid3 = (a, b, c) => [a, b, c].flatMap((y) => [a, b, c].map((x) => [x, y]));
  const ICON = {
    copy: () => { const s = svg([['rect', { x: 5.5, y: 5.5, width: 7.5, height: 8, rx: 1.5, ...st('#B3B3B3') }], P('M10.5 3.5V3a1 1 0 00-1-1h-5a1.5 1.5 0 00-1.5 1.5v5.5a1 1 0 001 1h.5', '#B3B3B3')]); s.classList.add('ci'); return s; },
    check: () => svg([P('M3.5 8.2l2.6 2.5L12.5 5', '#fff', 1.6)], 12),
    'Drop shadow': () => svg([['rect', { x: 2.5, y: 2.5, width: 8, height: 8, rx: 1, ...st('#fff') }], P('M12.5 5v6.5a1 1 0 01-1 1H5')]),
    'Inner shadow': () => svg([['rect', { x: 2.5, y: 2.5, width: 11, height: 11, rx: 1.5, ...st('#fff') }], ['path', { d: 'M4.5 11.5V5.5a1 1 0 011-1h6', ...st('#fff', 2), opacity: 0.55 }]]),
    'Layer blur': () => svg([...dots(grid3(3.5, 8, 12.5)), ...dots([[5.75, 5.75, 0.6], [10.25, 5.75, 0.6], [5.75, 10.25, 0.6], [10.25, 10.25, 0.6]], 0.6)]),
    'Background blur': () => svg([['rect', { x: 2.5, y: 2.5, width: 11, height: 11, rx: 1.5, ...st('#fff') }], ...dots(grid3(5.5, 8, 10.5))]),
    Noise: () => svg([['rect', { x: 2.5, y: 2.5, width: 11, height: 11, rx: 1.5, ...st('#fff') }], ...[[4.5, 4.5], [8.2, 5], [6, 7.6], [9.8, 8.3], [4.6, 10], [7.8, 10.4]].map(([x, y]) => ['rect', { x, y, width: 1.6, height: 1.6, fill: '#fff' }])]),
    Texture: () => svg(dots([[3.5, 4], [7, 3], [11.5, 4.5], [5, 7.5], [9.5, 8], [13, 8.5], [3.5, 11.5], [7.5, 12], [11.5, 12.5]])),
    Glass: () => svg([['circle', { cx: 8, cy: 8, r: 5.5, ...st('#fff') }], P('M4.5 9.5a4 4 0 005-5'), ['path', { d: 'M6 11.5a4 4 0 005.5-5.5', ...st('#fff', 2.4), opacity: 0.45 }]]),
  };
  const ln = (x1, y, x2, c) => P(`M${x1} ${y}H${x2}`, c, 1.2);
  const H_ALIGN = [
    (c) => svg([ln(3, 4.5, 13, c), ln(3, 8, 9, c), ln(3, 11.5, 11, c)]),
    (c) => svg([ln(3, 4.5, 13, c), ln(5, 8, 11, c), ln(4, 11.5, 12, c)]),
    (c) => svg([ln(3, 4.5, 13, c), ln(7, 8, 13, c), ln(5, 11.5, 13, c)]),
    (c) => svg([ln(3, 4.5, 13, c), ln(3, 8, 13, c), ln(3, 11.5, 13, c)]),
  ];
  const H_NAMES = ['Left', 'Center', 'Right', 'Justified'];
  const V_ALIGN = [
    (c) => svg([P('M3.5 3H12.5', c, 1.2), P('M8 12.5V5.5M5.5 8L8 5.5 10.5 8', c, 1.2)]),
    (c) => svg([P('M3.5 8H12.5', c, 1.2), P('M8 1.5V5.5M6 3.8L8 5.8 10 3.8M8 14.5V10.5M6 12.2L8 10.2 10 12.2', c, 1.2)]),
    (c) => svg([P('M3.5 13H12.5', c, 1.2), P('M8 3.5v7M5.5 8L8 10.5 10.5 8', c, 1.2)]),
  ];
  const V_NAMES = ['Top', 'Middle', 'Bottom'];

  /** Figma-style field: prefix (text or icon) + value. Copies `copy` (defaults to value). */
  function field(prefix, val, copy) {
    const f = h('div', 'f'); const pre = h('span', 'p');
    if (typeof prefix === 'string') pre.textContent = prefix; else pre.append(prefix);
    f.append(pre, h('span', 'v', val));
    if (copy === false) return f; // descriptive value, nothing worth copying
    f.append(ICON.copy());
    return copyable(f, copy == null ? val : copy);
  }
  // Figma's padding icons: horizontal (bars left/right), vertical (bars top/bottom), and per side.
  const PAD_ICON = {
    h: () => svg([['rect', { x: 2.5, y: 2.5, width: 11, height: 11, rx: 1.5, ...st('#7A7A7A') }], ['rect', { x: 4.5, y: 5, width: 1.4, height: 6, rx: 0.5, fill: '#B3B3B3' }], ['rect', { x: 10.1, y: 5, width: 1.4, height: 6, rx: 0.5, fill: '#B3B3B3' }]]),
    v: () => svg([['rect', { x: 2.5, y: 2.5, width: 11, height: 11, rx: 1.5, ...st('#7A7A7A') }], ['rect', { x: 5, y: 4.5, width: 6, height: 1.4, rx: 0.5, fill: '#B3B3B3' }], ['rect', { x: 5, y: 10.1, width: 6, height: 1.4, rx: 0.5, fill: '#B3B3B3' }]]),
    side: (i) => {
      const bar = [{ x: 5, y: 4.5, width: 6, height: 1.4 }, { x: 10.1, y: 5, width: 1.4, height: 6 }, { x: 5, y: 10.1, width: 6, height: 1.4 }, { x: 4.5, y: 5, width: 1.4, height: 6 }][i];
      return svg([['rect', { x: 2.5, y: 2.5, width: 11, height: 11, rx: 1.5, ...st('#7A7A7A') }], ['rect', { ...bar, rx: 0.5, fill: '#B3B3B3' }]]);
    },
  };
  // Figma's stroke-side icons: a box with one edge highlighted (0 top, 1 right, 2 bottom, 3 left).
  const SIDE_ICON = (i) => {
    const d = ['M3 3.5H13', 'M12.5 3V13', 'M3 12.5H13', 'M3.5 3V13'][i];
    return svg([['rect', { x: 3.5, y: 3.5, width: 9, height: 9, rx: 1, stroke: '#7A7A7A', 'stroke-width': 1, 'stroke-dasharray': '1.5 1.5' }], P(d, '#FFFFFF', 1.6)]);
  };
  // Figma's corner icons: ⌜ ⌝ ⌟ ⌞ (0 top-left, 1 top-right, 2 bottom-right, 3 bottom-left).
  const CORNER_ICON = (i) => svg([P(['M4 12V7a3 3 0 013-3h5', 'M4 4h5a3 3 0 013 3v5', 'M12 4v5a3 3 0 01-3 3H4', 'M12 12H7a3 3 0 01-3-3V4'][i], '#B3B3B3', 1.3)]);
  /** Four per-side / per-corner values as a Figma-style 2 × 2 grid of copyable fields. */
  const grid4 = (icons, vals, order) => [row(field(icons(order[0]), len(vals[order[0]])), field(icons(order[1]), len(vals[order[1]]))),
    row(field(icons(order[2]), len(vals[order[2]])), field(icons(order[3]), len(vals[order[3]])))];
  /** Padding the way Figma shows it: horizontal + vertical, or four sides when they differ. */
  function paddingFields(p) {
    const [t, r, b, l] = p;
    if (Math.abs(t - b) < 0.01 && Math.abs(l - r) < 0.01) {
      return [row(field(PAD_ICON.h(), len(l)), field(PAD_ICON.v(), len(t)))];
    }
    return [row(field(PAD_ICON.side(3), len(l)), field(PAD_ICON.side(0), len(t))), row(field(PAD_ICON.side(1), len(r)), field(PAD_ICON.side(2), len(b)))];
  }
  /** Value box with a visible copy icon (was a dropdown in Figma). */
  function valueBox(value, meta, copy) {
    const d = h('div', 'dd'); d.append(h('span', 'v', value), h('span', 'm', meta || ''), ICON.copy());
    return copyable(d, copy == null ? value : copy);
  }
  const row = (...kids) => { const r = h('div', 'row'); r.append(...kids.filter(Boolean)); return r; };
  const label = (t, color) => { const l = h('div', 'lb'); if (color) { dotted.add(color); const d = h('span', 'ld'); d.style.background = color; l.append(d); } l.append(t); return l; };
  const spacer = () => null; // a lone field spans the full row (no empty placeholder box)
  function prop(l, v, color, copy) {
    const r = h('div', 'pr'); const lab = h('span', 'pl');
    if (color) { dotted.add(color); const d = h('span', 'ld'); d.style.background = color; lab.append(d); }
    lab.append(l); r.append(lab, h('span', 'pv', v));
    if (copy === false) return r; // descriptive row, nothing worth copying
    r.append(ICON.copy());
    return copyable(r, copy == null ? v : copy);
  }
  const divider = () => h('div', 'dv');
  function section(title, meta) {
    const s = h('div', 'sec'); const t = h('div', 'st');
    t.append(h('span', 'tt', title), h('span', 'tm', meta || '')); s.append(t); return s;
  }
  function colorRow(c) {
    const r = h('div', 'cr'); const sw = h('span', 'sw'); const i = h('span', 'swi');
    i.style.background = rgbaCss(c); sw.append(i);
    r.append(sw, h('span', 'v', hex(c)), h('span', 'op', alphaPct(c)), ICON.copy());
    return copyable(r, hexCopy(c));
  }
  function paintRow(name, cssBg, copy) {
    const r = h('div', 'cr'); const sw = h('span', 'sw'); const i = h('span', 'swi');
    if (cssBg) i.style.backgroundImage = cssBg; else i.style.background = '#5B5B5B';
    sw.append(i); r.append(sw, h('span', 'v', name), ICON.copy());
    return copyable(r, copy || name);
  }
  function seg(icons, activeIdx, names) {
    const g = h('div', 'seg');
    icons.forEach((mk, i) => { const b = h('span', i === activeIdx ? 'on' : ''); b.append(mk(i === activeIdx ? '#FFFFFF' : '#7A7A7A')); g.append(b); });
    g.title = names[activeIdx]; // view only: alignment is shown, not copied
    return g;
  }
  function sizeNode(w, hh) {
    const s = h('span', 'sz');
    s.append(h('span', 'k', 'W'), h('span', null, len(w)), h('span', 'k k2', 'H'), h('span', null, len(hh)));
    return s; // view only: W and H are copied from the Layout fields
  }
  function footer(short) {
    const wrap = h('div', 'ftw');
    // Colour key: only colours drawn on the page that no dotted row above already explains.
    const keys = Object.keys(C).filter((k) => k !== 'bounds' && used.has(k) && !dotted.has(C[k]));
    if (keys.length) {
      const lg = h('div', 'legend'); lg.append(h('span', null, 'On page:'));
      for (const k of keys) { const it = h('span', 'li'); const d = h('span', 'ld'); d.style.background = C[k]; it.append(d, LEGEND[k]); lg.append(it); }
      wrap.append(lg);
    }
    const f = h('div', 'ft');
    if (pinned) f.append(h('span', 'pin', short ? 'Pinned · click to copy' : 'Pinned · click any value to copy'), h('span', null, 'Esc'));
    else if (short) f.append(h('span', null, 'Click to pin'), h('span', null, 'C Copy · Esc'));
    else f.append(h('span', null, 'Click to pin & copy values'), h('span', null, 'C  Copy CSS  ·  Esc'));
    wrap.append(f);
    return wrap;
  }

  // ---------------------------------------------------------------- style readers
  const sides = ['Top', 'Right', 'Bottom', 'Left'];
  const box4 = (cs, p) => sides.map((s) => num(cs[p + s + (p === 'border' ? 'Width' : '')]));
  const allEqual = (a) => a.every((v) => Math.abs(v - a[0]) < 0.01);
  function selector(el) {
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean) : [];
    if (cls.length) s += '.' + cls.slice(0, 3).join('.');
    return s.length > 60 ? s.slice(0, 59) + '…' : s;
  }
  const isFlex = (cs) => /flex/.test(cs.display);
  const isGrid = (cs) => /grid/.test(cs.display);
  function layoutMeta(cs) {
    if (isFlex(cs)) return 'Auto layout · ' + (/column/.test(cs.flexDirection) ? 'Vertical' : 'Horizontal') + (cs.flexWrap === 'wrap' ? ' · Wrap' : '');
    if (isGrid(cs)) {
      const cols = cs.gridTemplateColumns && cs.gridTemplateColumns !== 'none' ? cs.gridTemplateColumns.split(/\s+(?![^(]*\))/).length : 1;
      return `Grid · ${cols} col${cols > 1 ? 's' : ''}`;
    }
    if (/inline/.test(cs.display)) return 'Inline';
    return 'Frame';
  }
  const gapPx = (v) => (v === 'normal' ? 0 : num(v));

  /**
   * Spacing rows that only show what exists:
   * all equal → "X around", top=bottom & left=right → "X horizontal / vertical", else each non-zero side.
   */
  function spacingRows(vals, title, color) {
    const out = [];
    if (!vals.some(nz)) return out;
    const [t, r, b, l] = vals;
    if (allEqual(vals)) { out.push(prop(title + ' around', len(t), color)); return out; }
    if (Math.abs(t - b) < 0.01 && Math.abs(l - r) < 0.01) {
      if (nz(l)) out.push(prop(title + ' horizontal', len(l), color));
      if (nz(t)) out.push(prop(title + ' vertical', len(t), color));
      return out;
    }
    ['top', 'right', 'bottom', 'left'].forEach((s, i) => { if (nz(vals[i])) out.push(prop(title + ' ' + s, len(vals[i]), color)); });
    return out;
  }

  function visibleKids(el) {
    const out = [];
    for (const c of el.children) {
      if (out.length > 300) break;
      const cs = getComputedStyle(c);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'absolute' || cs.position === 'fixed') continue;
      const r = c.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) continue;
      out.push({ el: c, r });
    }
    return out;
  }
  /** Actual gaps between consecutive children along the main axis. */
  function childGaps(el, cs) {
    if (!(isFlex(cs) || isGrid(cs))) return [];
    const kids = visibleKids(el); if (kids.length < 2) return [];
    const vertical = isFlex(cs) && /column/.test(cs.flexDirection);
    const sorted = kids.slice().sort((a, b) => (vertical ? a.r.top - b.r.top : a.r.left - b.r.left) || (a.r.top - b.r.top));
    const gaps = [];
    for (let i = 0; i < sorted.length - 1 && i < 100; i++) {
      const a = sorted[i].r, b = sorted[i + 1].r;
      if (!vertical && b.left > a.right + 0.5 && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)) gaps.push({ axis: 'x', x: a.right, y: Math.min(a.top, b.top), w: b.left - a.right, h: Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top) });
      if (vertical && b.top > a.bottom + 0.5) gaps.push({ axis: 'y', x: Math.min(a.left, b.left), y: a.bottom, w: Math.max(a.right, b.right) - Math.min(a.left, b.left), h: b.top - a.bottom });
    }
    if (isGrid(cs) || cs.flexWrap === 'wrap') {
      const rows = [...new Set(kids.map((k) => Math.round(k.r.top)))].sort((a, b) => a - b);
      const r = el.getBoundingClientRect(); const p = box4(cs, 'padding'), bw = box4(cs, 'border');
      for (let i = 0; i < rows.length - 1; i++) {
        const top = Math.max(...kids.filter((k) => Math.round(k.r.top) === rows[i]).map((k) => k.r.bottom));
        if (rows[i + 1] > top + 0.5) gaps.push({ axis: 'y', x: r.left + bw[3] + p[3], y: top, w: r.width - p[1] - p[3] - bw[1] - bw[3], h: rows[i + 1] - top });
      }
    }
    return gaps;
  }
  function gutterRows(el, cs, gaps) {
    const out = [];
    if (!gaps.length) return out;
    const auto = isFlex(cs) && /space-(between|around|evenly)/.test(cs.justifyContent);
    const xs = gaps.filter((g) => g.axis === 'x').map((g) => g.w), ys = gaps.filter((g) => g.axis === 'y').map((g) => g.h);
    const describe = (arr) => (allEqual(arr) ? len(arr[0]) : `${len(Math.min(...arr))} – ${len(Math.max(...arr))}`);
    if (xs.length) out.push(prop(auto && !(isFlex(cs) && /column/.test(cs.flexDirection)) ? 'Gutter (auto)' : 'Gutter ↔', describe(xs), C.gutter));
    if (ys.length) out.push(prop(auto && /column/.test(cs.flexDirection) ? 'Gutter (auto)' : 'Gutter ↕', describe(ys), C.gutter));
    return out;
  }
  function radPx(v, w, hh) {
    const first = String(v).split(' ')[0];
    const n = first.endsWith('%') ? (num(first) / 100) * Math.min(w, hh) : num(first);
    return Math.min(n, Math.min(w, hh) / 2);
  }
  function radii(cs, r) {
    return ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].map((k) => radPx(cs[k], r.width, r.height));
  }
  function smoothing(cs) {
    const shape = (cs.getPropertyValue('corner-shape') || '').trim();
    if (!shape || shape === 'round') return null;
    if (/squircle/.test(shape)) return 'iOS · squircle';
    const ks = fnArgs(shape, 'superellipse').map((k) => (k === 'infinity' ? Infinity : num(k)));
    if (ks.length) {
      const k = Math.max(...ks);
      if (k <= 1) return null;
      if (Math.abs(k - 2) < 0.01) return 'iOS · squircle';
      return 'Smoothing · superellipse(' + k + ')';
    }
    if (/bevel|notch|scoop|square/.test(shape)) return cap(shape.split(' ')[0]);
    return null;
  }

  // ---------------------------------------------------------------- images
  // Every image row keeps a reference here; buttons carry only an index.
  let imgItems = [];
  const SAFE_URL = /^(https?:|data:image\/|blob:)/i;
  const sizeCache = new Map();
  function absUrl(u, base) { try { const x = new URL(u, base || doc.baseURI).href; return SAFE_URL.test(x) ? x : null; } catch { return null; } }
  /** Largest candidate from a srcset string. */
  function bestFromSrcset(srcset, base) {
    let best = null, bestScore = -1;
    for (const part of (srcset || '').split(/,\s+(?=\S)/)) {
      const [u, d] = part.trim().split(/\s+/);
      if (!u) continue;
      const score = d ? (d.endsWith('w') ? num(d) : num(d) * 1000) : 1000;
      if (score > bestScore) { bestScore = score; best = absUrl(u, base); }
    }
    return best;
  }
  /** url() values from a background-image layer; for image-set() picks the highest density. */
  function urlsFromLayer(layer) {
    const set = fnArgs(layer, 'image-set')[0] || fnArgs(layer, '-webkit-image-set')[0];
    const src = set != null ? set : layer;
    const cands = splitTop(src).map((c) => {
      const u = fnArgs(c, 'url')[0]; if (u == null) return null;
      const dens = (c.match(/(\d+(?:\.\d+)?)x\s*$/) || [])[1];
      return { u: u.replace(/^["']|["']$/g, ''), d: dens ? num(dens) : 1 };
    }).filter(Boolean);
    if (!cands.length) return [];
    if (set != null) { cands.sort((a, b) => b.d - a.d); return [absUrl(cands[0].u)].filter(Boolean); }
    return cands.map((c) => absUrl(c.u)).filter(Boolean);
  }
  function formatOf(url, blobType) {
    const t = blobType || (url.startsWith('data:') ? (url.match(/^data:image\/([a-z0-9+.-]+)/i) || [])[1] : null);
    if (t) return t.replace(/^image\//, '').replace('svg+xml', 'svg').replace('jpeg', 'jpg').toUpperCase();
    const ext = (url.split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i) || [])[1];
    return ext ? ext.replace('jpeg', 'jpg').toUpperCase() : 'IMAGE';
  }
  // Only raster images (JPG, PNG, WebP, GIF, AVIF…). SVG icons are skipped.
  const isSvgUrl = (u) => /\.svg(\?|#|$)|^data:image\/svg/i.test(u);
  /** Images that belong to this element itself (Figma: image fills). */
  function ownImages(el, cs) {
    const out = [];
    if (el.tagName === 'IMG') {
      const pic = el.parentElement && el.parentElement.tagName === 'PICTURE' ? el.parentElement : null;
      let url = bestFromSrcset(el.srcset, el.baseURI);
      if (pic) for (const s of pic.querySelectorAll('source[srcset]')) { const u = bestFromSrcset(s.srcset, el.baseURI); if (u && !url) url = u; }
      url = url || absUrl(el.currentSrc || el.src);
      if (url && !isSvgUrl(url)) out.push({ kind: 'img', url, node: el, w: url === el.currentSrc ? el.naturalWidth : 0, h: url === el.currentSrc ? el.naturalHeight : 0 });
    } else if (el.tagName === 'VIDEO' && el.poster) {
      const url = absUrl(el.poster); if (url && !isSvgUrl(url)) out.push({ kind: 'img', url, node: el });
    } else if (el.tagName === 'CANVAS') {
      out.push({ kind: 'canvas', node: el, w: el.width, h: el.height });
    }
    const bi = cs.backgroundImage;
    if (bi && bi !== 'none') for (const layer of splitTop(bi)) for (const url of urlsFromLayer(layer)) if (!isSvgUrl(url)) out.push({ kind: 'img', url, node: el });
    return out;
  }
  /** Images inside an element (only gathered when pinned, to keep hovering fast). */
  function innerImages(el) {
    const out = [], seen = new Set();
    const vis = (n) => { const r = n.getBoundingClientRect(); return r.width > 4 && r.height > 4; };
    for (const n of el.querySelectorAll('img, video[poster], canvas')) {
      if (out.length >= 8) break;
      if (!vis(n)) continue;
      for (const it of ownImages(n, getComputedStyle(n))) { const key = it.url || it.node; if (!seen.has(key)) { seen.add(key); out.push(it); } }
    }
    let scanned = 0;
    for (const n of el.querySelectorAll('*')) {
      if (out.length >= 8 || ++scanned > 400) break;
      const bi = getComputedStyle(n).backgroundImage;
      if (!bi || bi === 'none' || !/url\(/.test(bi) || !vis(n)) continue;
      for (const layer of splitTop(bi)) for (const url of urlsFromLayer(layer)) if (!isSvgUrl(url) && !seen.has(url)) { seen.add(url); out.push({ kind: 'img', url, node: n }); }
    }
    return out;
  }
  const countInnerImages = (el) => [...el.querySelectorAll('img, video[poster], canvas')].filter((n) => !isSvgUrl(n.currentSrc || n.src || n.poster || '')).length;
  function probeSize(item, textNode) {
    if (item.w && item.h) return;
    if (!item.url) return;
    const done = (w, hh) => { item.w = w; item.h = hh; if (textNode && textNode.isConnected) textNode.textContent = `${formatOf(item.url)} · ${w} × ${hh}`; };
    if (sizeCache.has(item.url)) { const s = sizeCache.get(item.url); done(s[0], s[1]); return; }
    const im = new Image(); im.decoding = 'async';
    im.onload = () => { sizeCache.set(item.url, [im.naturalWidth, im.naturalHeight]); done(im.naturalWidth, im.naturalHeight); };
    im.onerror = () => { if (textNode && textNode.isConnected) textNode.textContent = formatOf(item.url); };
    im.src = item.url;
  }
  const ACT_ICON = {
    copy: () => svg([['rect', { x: 5.5, y: 5.5, width: 7.5, height: 8, rx: 1.5, ...st('#FFFFFF') }], P('M10.5 3.5V3a1 1 0 00-1-1h-5a1.5 1.5 0 00-1.5 1.5v5.5a1 1 0 001 1h.5', '#FFFFFF')]),
    link: () => svg([P('M6.8 9.2a2.6 2.6 0 003.7 0l2-2a2.6 2.6 0 00-3.7-3.7l-.6.6', '#B3B3B3'), P('M9.2 6.8a2.6 2.6 0 00-3.7 0l-2 2a2.6 2.6 0 003.7 3.7l.6-.6', '#B3B3B3')]),
    open: () => svg([P('M9 3h4v4M13 3L7.5 8.5', '#B3B3B3'), P('M11.5 9.5V12a1 1 0 01-1 1H4a1 1 0 01-1-1V5.5a1 1 0 011-1h2.5', '#B3B3B3')]),
  };
  function imageRow(item) {
    const i = imgItems.push(item) - 1;
    const r = h('div', 'imr');
    const th = h('span', 'th');
    if (item.url) { const im = doc.createElement('img'); im.alt = ''; im.decoding = 'async'; im.referrerPolicy = 'no-referrer'; im.src = item.url; th.append(im); }
    else th.textContent = item.kind === 'svg' ? 'SVG' : 'IMG';
    const info = h('span', 'imi');
    const label0 = item.kind === 'svg' ? `SVG · ${item.w} × ${item.h}` : item.kind === 'canvas' ? `Canvas · ${item.w} × ${item.h}` :
      (item.w ? `${formatOf(item.url)} · ${item.w} × ${item.h}` : `${formatOf(item.url)} · …`);
    const top = h('span', 'v', label0);
    const name = item.url ? safeDecode((item.url.split(/[?#]/)[0].split('/').pop() || '').slice(0, 80)) || 'image' :item.kind === 'svg' ? 'Inline vector' : 'Canvas';
    info.append(top, h('span', 'ims', item.url && item.url.startsWith('data:') ? 'Embedded image' : name));
    r.append(th, info);
    const btn = (act, title) => { const b = h('span', 'ib'); b.dataset.act = act; b.dataset.i = String(i); b.title = title; b.append(ACT_ICON[act === 'img-copy' ? 'copy' : act === 'img-link' ? 'link' : 'open']()); return b; };
    r.dataset.act = 'img-copy'; r.dataset.i = String(i); // the whole row copies the image
    const cp = btn('img-copy', item.kind === 'svg' || item.kind === 'svgurl' ? 'Copy SVG' : 'Copy image to clipboard (original size)');
    cp.classList.add('primary'); r.append(cp);
    if (item.url && /^https?:/i.test(item.url)) r.append(btn('img-open', 'Open original'));
    probeSize(item, top);
    return r;
  }
  async function svgText(item) {
    if (item.kind === 'svg') {
      const c = item.node.cloneNode(true);
      if (!c.getAttribute('xmlns')) c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      return new XMLSerializer().serializeToString(c);
    }
    const res = await fetch(item.url, { mode: 'cors', credentials: 'omit' });
    if (!res.ok) throw new Error('fetch');
    return res.text();
  }
  /** Original pixels as PNG (the only image type the clipboard takes). PNG originals are copied byte-for-byte. */
  /** Image bytes: straight from the page when the site allows it, otherwise through the extension (optional permission). */
  async function imageBytes(item) {
    try {
      const res = await fetch(item.url, { mode: 'cors', credentials: 'omit', cache: 'force-cache' });
      if (res.ok) return await res.blob();
    } catch { /* site blocks cross-origin reads */ }
    if (!EXT || !/^https?:/i.test(item.url) || item.url.length > 4096) throw new Error('blocked');
    const r = await chrome.runtime.sendMessage({ type: 'bluffy:fetch-image', url: item.url });
    if (r && r.ok) {
      const bin = atob(r.data); const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: r.type });
    }
    const err = new Error('blocked'); err.needPermission = !!(r && r.needPermission); throw err;
  }
  async function pngBlob(item) {
    if (item.kind === 'canvas') return new Promise((res, rej) => item.node.toBlob((b) => (b ? res(b) : rej(new Error('canvas'))), 'image/png'));
    const blob = await imageBytes(item);
    const bmp = await createImageBitmap(blob);
    item.w = bmp.width; item.h = bmp.height;
    if (blob.type === 'image/png') { bmp.close(); return blob; }
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0); bmp.close();
    return c.convertToBlob({ type: 'image/png' });
  }
  function imageAction(act, item) {
    if (!item) return;
    if (act === 'img-link') { copy(item.url, 'image link'); return; }
    if (act === 'img-open') { if (/^https?:/i.test(item.url || '')) window.open(item.url, '_blank', 'noopener,noreferrer'); return; }
    // Call clipboard.write synchronously inside the click so Chrome keeps the user gesture.
    if (item.kind === 'svg' || item.kind === 'svgurl') {
      const p = svgText(item).then((t) => new Blob([t], { type: 'text/plain' }));
      navigator.clipboard.write([new ClipboardItem({ 'text/plain': p })])
        .then(() => showToast('Copied SVG code — paste into Figma as vectors'))
        .catch(() => showToast('This site blocks reading the SVG — use Open original'));
      return;
    }
    showToast('Copying image…');
    let needPermission = false;
    const png = pngBlob(item).catch((e) => { needPermission = !!(e && e.needPermission); throw e; });
    navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      .then(() => showToast(`Copied image · ${item.w} × ${item.h} at original size`))
      .catch(() => {
        if (needPermission) askImagePermission();
        else showToast(/^https?:/i.test(item.url || '') ? 'Could not copy this image — use Open original' : 'Could not copy this image');
      });
  }

  function fillsOf(el, cs) {
    const out = [];
    const bi = cs.backgroundImage;
    if (bi && bi !== 'none') {
      for (const lay of splitTop(bi)) {
        if (/url\(/i.test(lay) && !/gradient\(/.test(lay)) continue; // image layers are listed as image rows
        let name = 'Image', css = null;
        if (/^(repeating-)?linear-gradient/.test(lay)) name = 'Linear gradient';
        else if (/^(repeating-)?radial-gradient/.test(lay)) name = 'Radial gradient';
        else if (/^(repeating-)?conic-gradient/.test(lay)) name = 'Angular gradient';
        if (name !== 'Image' && !/url\(/i.test(lay)) css = lay;
        out.push(paintRow(name, css, css ? 'background-image: ' + css + ';' : name));
      }
    }
    const bg = parseColor(cs.backgroundColor);
    if (bg && bg.a > 0) out.push(colorRow(bg));
    if (el instanceof SVGElement && cs.fill && cs.fill !== 'none' && !/url\(/.test(cs.fill)) {
      const c = parseColor(cs.fill); if (c && c.a > 0) out.push(colorRow({ ...c, a: r2(c.a * num(cs.fillOpacity || 1)) }));
    }
    return out;
  }
  function strokesSection(el, cs) {
    const sec = section('Stroke'); let any = false;
    const w = box4(cs, 'border'); const sty = sides.map((s) => cs['border' + s + 'Style']);
    const live = sides.map((s, i) => w[i] > 0 && sty[i] !== 'none' && sty[i] !== 'hidden');
    if (live.some(Boolean)) {
      const i = live.indexOf(true); const c = parseColor(cs['border' + sides[i] + 'Color']);
      if (c) sec.append(colorRow(c));
      const uniform = live.every(Boolean) && allEqual(w);
      const weight = uniform ? len(w[i]) : w.map((v, k) => (live[k] ? r2(v) : 0)).join(' · ') + 'px';
      if (uniform) sec.append(row(field('≡', weight), field('▣', 'Inside', false), field('┄', cap(sty[i]), false)));
      else sec.append(...grid4(SIDE_ICON, w.map((v, k) => (live[k] ? v : 0)), [0, 1, 2, 3]), row(field('▣', 'Inside', false), field('┄', cap(sty[i]), false)));
      any = true;
    }
    const ow = num(cs.outlineWidth);
    if (cs.outlineStyle !== 'none' && ow > 0) {
      const c = parseColor(cs.outlineColor); if (c) sec.append(colorRow(c));
      sec.append(row(field('≡', len(ow)), field('▣', 'Outside', false), field('┄', cap(cs.outlineStyle), false)));
      any = true;
    }
    if (el instanceof SVGElement && cs.stroke && cs.stroke !== 'none' && num(cs.strokeWidth) > 0) {
      const c = parseColor(cs.stroke); if (c) sec.append(colorRow(c));
      sec.append(row(field('≡', len(num(cs.strokeWidth))), field('▣', 'Center', false), field('┄', cs.strokeDasharray && cs.strokeDasharray !== 'none' ? 'Dashed' : 'Solid', false)));
      any = true;
    }
    return any ? sec : null;
  }

  // ---- effects (only what exists)
  function parseShadowList(str) {
    if (!str || str === 'none') return [];
    return splitTop(str).map((s) => {
      const inset = /\binset\b/.test(s);
      const cm = s.match(COLOR_RE); const colorStr = cm ? cm[0] : 'rgb(0, 0, 0)';
      const nums = (s.replace(colorStr, '').replace(/\binset\b/, '').match(/-?[\d.]+(?=px|\s|$)/g) || []).map(Number);
      return { type: inset ? 'Inner shadow' : 'Drop shadow', x: nums[0] || 0, y: nums[1] || 0, blur: nums[2] || 0, spread: nums[3] || 0, color: parseColor(colorStr) || { r: 0, g: 0, b: 0, a: 1 }, css: s };
    });
  }
  function svgFilterKind(value) {
    for (const ref of fnArgs(value, 'url')) {
      const id = ref.replace(/^["']|["']$/g, '').split('#')[1];
      if (!id) continue;
      const f = doc.getElementById(id);
      if (!f) continue;
      const disp = f.querySelector('feDisplacementMap');
      if (disp) return { kind: 'Glass', scale: num(disp.getAttribute('scale')) };
      const turb = f.querySelector('feTurbulence');
      if (turb) return { kind: 'Noise', freq: turb.getAttribute('baseFrequency') || '—', octaves: turb.getAttribute('numOctaves') || '1' };
    }
    return null;
  }
  function effectsOf(el, cs, isText) {
    const fx = [];
    for (const s of parseShadowList(isText ? cs.textShadow : cs.boxShadow)) { if (isText) s.spread = null; fx.push(s); }
    for (const a of fnArgs(cs.filter, 'drop-shadow')) { const s = parseShadowList(a)[0]; if (s) { s.spread = null; fx.push(s); } }
    const lb = fnArgs(cs.filter, 'blur')[0]; if (lb != null) fx.push({ type: 'Layer blur', blur: num(lb) });
    const bdf = cs.backdropFilter || cs.webkitBackdropFilter || '';
    const bb = fnArgs(bdf, 'blur')[0];
    const special = svgFilterKind(bdf) || svgFilterKind(cs.filter);
    if (special && special.kind === 'Glass') fx.push({ type: 'Glass', blur: bb != null ? num(bb) : 0, scale: special.scale });
    else if (bb != null) fx.push({ type: 'Background blur', blur: num(bb) });
    if (special && special.kind === 'Noise') fx.push({ type: 'Noise', freq: special.freq, octaves: special.octaves });
    const bi = cs.backgroundImage || '';
    if (/feTurbulence/i.test(bi) && !fx.some((e) => e.type === 'Noise')) fx.push({ type: 'Noise', freq: 'SVG', octaves: '—' });
    else if (/url\(/.test(bi) && /repeat/.test(cs.backgroundRepeat) && !/no-repeat/.test(cs.backgroundRepeat) && cs.backgroundSize !== 'cover' && cs.backgroundSize !== 'contain') {
      fx.push({ type: 'Texture', size: cs.backgroundSize && cs.backgroundSize !== 'auto' ? cs.backgroundSize : 'auto' });
    }
    return fx;
  }
  function fxSummary(e) {
    if (e.type === 'Drop shadow' || e.type === 'Inner shadow') {
      const parts = [len(e.x), len(e.y), len(e.blur)]; if (e.spread != null) parts.push(len(e.spread));
      return `${parts.join(' ')} · ${hex(e.color)} ${alphaPct(e.color)}`;
    }
    if (e.type === 'Layer blur' || e.type === 'Background blur') return len(e.blur);
    if (e.type === 'Glass') return `Frost ${len(e.blur)} · Refraction ${r2(e.scale)}`;
    if (e.type === 'Noise') return `Freq ${e.freq} · Oct ${e.octaves}`;
    if (e.type === 'Texture') return 'Size ' + e.size;
    return '';
  }
  function fxCss(e) {
    if (e.type === 'Drop shadow' || e.type === 'Inner shadow') return (e.type === 'Inner shadow' ? 'inset ' : '') + `${len(e.x)} ${len(e.y)} ${len(e.blur)}${e.spread != null ? ' ' + len(e.spread) : ''} ${rgbaCss(e.color)}`;
    if (e.type === 'Layer blur') return `filter: blur(${len(e.blur)});`;
    if (e.type === 'Background blur' || e.type === 'Glass') return `backdrop-filter: blur(${len(e.blur)});`;
    return fxSummary(e);
  }
  function fxBlock(e) {
    if (compact) return prop(e.type, fxSummary(e), null, fxCss(e));
    const b = h('div', 'fx'); const chip = h('div', 'fxc');
    chip.append((ICON[e.type] || ICON['Drop shadow'])(), h('span', 'n', e.type));
    b.append(chip);
    const d = h('div', 'fxd');
    if (e.type === 'Drop shadow' || e.type === 'Inner shadow') {
      d.append(label('Position'), row(field('X', len(e.x)), field('Y', len(e.y))));
      d.append(label(e.spread == null ? 'Blur' : 'Blur · Spread'), row(field('◌', len(e.blur)), e.spread == null || !nz(e.spread) ? spacer() : field('⤢', len(e.spread))));
      d.append(label('Color'), colorRow(e.color));
    } else if (e.type === 'Layer blur' || e.type === 'Background blur') {
      d.append(row(field('◌', len(e.blur)), spacer()));
    } else if (e.type === 'Glass') {
      d.append(row(field('Frost', len(e.blur)), field('Refr.', r2(e.scale))));
    } else if (e.type === 'Noise') {
      d.append(row(field('Freq', e.freq), field('Oct', e.octaves)));
    } else if (e.type === 'Texture') {
      d.append(row(field('Size', e.size), spacer()));
    }
    b.append(d); return b;
  }
  function effectsSection(el, cs, isText) {
    const fx = effectsOf(el, cs, isText);
    if (!fx.length) return null;
    const s = section('Effects', String(fx.length)); fx.forEach((e) => s.append(fxBlock(e))); return s;
  }

  // ---------------------------------------------------------------- hover state (default → hover)
  // Reads the page's own :hover rules, so only properties the site really changes on hover are compared.
  let hoverRules = null, hoverRulesAt = 0;
  function getHoverRules() {
    if (hoverRules && performance.now() - hoverRulesAt < 5000) return hoverRules;
    const out = [];
    const walk = (rules) => {
      for (const r of rules) {
        try {
          if (r.selectorText && r.selectorText.includes(':hover')) { const props = [...r.style]; if (props.length) out.push({ sel: r.selectorText, props }); }
          else if (r.cssRules) {
            if (r.media && r.media.mediaText && !matchMedia(r.media.mediaText).matches) continue;
            walk(r.cssRules);
          }
        } catch { /* skip */ }
        if (out.length > 4000) return;
      }
    };
    for (const s of [...doc.styleSheets, ...(doc.adoptedStyleSheets || [])]) { try { walk(s.cssRules); } catch { /* cross-origin sheet */ } }
    hoverRules = out; hoverRulesAt = performance.now();
    return out;
  }
  /** Which hover rules apply to el right now, the element whose :hover triggers them, and the properties they set. */
  function hoverMatch(el) {
    const props = new Set(); let anchor = null;
    for (const r of getHoverRules()) {
      for (const sel of splitTop(r.sel)) {
        if (!sel.includes(':hover')) continue;
        let ok = false; try { ok = el.matches(sel); } catch { ok = false; }
        if (!ok) continue;
        r.props.forEach((p) => props.add(p));
        for (const comp of sel.split(/\s*[>+~]\s*|\s+(?![^[(]*[\])])/)) {
          if (!comp.includes(':hover')) continue;
          let a = null; try { a = el.closest(comp); } catch { a = null; }
          if (a && (!anchor || a.contains(anchor))) anchor = a;
        }
      }
    }
    return props.size && anchor ? { anchor, props: [...props] } : null;
  }
  const HOVER_PROPS = {
    'color': 'Text color', 'background-color': 'Fill', 'background-image': 'Fill image',
    'border-top-color': 'Stroke', 'border-right-color': 'Stroke', 'border-bottom-color': 'Stroke', 'border-left-color': 'Stroke',
    'border-top-width': 'Stroke weight', 'outline-color': 'Outline', 'fill': 'Fill', 'stroke': 'Stroke',
    'box-shadow': 'Shadow', 'text-shadow': 'Text shadow', 'opacity': 'Opacity', 'transform': 'Transform', 'scale': 'Scale', 'translate': 'Move', 'rotate': 'Rotate',
    'filter': 'Filter', 'backdrop-filter': 'Background blur', 'text-decoration-line': 'Underline', 'text-decoration-color': 'Underline color',
    'border-top-left-radius': 'Radius', 'font-weight': 'Weight', 'letter-spacing': 'Letter spacing',
  };
  const COLOR_PROPS = /color$|^fill$|^stroke$/;
  const hoverCache = new WeakMap();
  /** Default values via a hidden, un-hovered copy of the hover anchor placed next to it. */
  function defaultValues(el, anchor, props) {
    if (!anchor.parentNode || anchor.getElementsByTagName('*').length > 800) return null;
    const path = []; let n = el;
    while (n !== anchor) { const p = n.parentElement; if (!p) return null; path.unshift([...p.children].indexOf(n)); n = p; }
    const ar = anchor.getBoundingClientRect();
    const c = anchor.cloneNode(true);
    for (const [k, v] of [['position', 'absolute'], ['visibility', 'hidden'], ['pointer-events', 'none'], ['left', '-99999px'], ['top', '0'], ['width', ar.width + 'px'], ['height', ar.height + 'px'], ['transition', 'none']]) c.style.setProperty(k, v, 'important');
    for (const d of c.querySelectorAll('*')) d.style.setProperty('transition', 'none', 'important');
    anchor.parentNode.insertBefore(c, anchor.nextSibling);
    try {
      let t = c; for (const i of path) { t = t.children[i]; if (!t) return null; }
      const cs = getComputedStyle(t); const out = {};
      for (const p of props) out[p] = cs.getPropertyValue(p);
      return out;
    } finally { c.remove(); }
  }
  let lastHover = { el: null, dirty: false, res: null };
  const waiting = new WeakSet();
  function hoverDiff(el) {
    if (pinned) return hoverCache.get(el) || null; // while pinned the mouse may be off the element: use what we saw
    if (lastHover.el === el && !lastHover.dirty) return lastHover.res; // measured once per hovered element
    const res = measureHover(el);
    lastHover = { el, dirty: false, res };
    return res;
  }
  function measureHover(el) {
    const m = hoverMatch(el); if (!m) { hoverCache.delete(el); return null; }
    const props = m.props.filter((p) => HOVER_PROPS[p]);
    if (!props.length) return null;
    const before = defaultValues(el, m.anchor, props); if (!before) return null;
    const cs = getComputedStyle(el); const rows = []; const seen = new Set();
    for (const p of props) {
      const a = before[p], b = cs.getPropertyValue(p);
      if (a === b || seen.has(HOVER_PROPS[p])) continue;
      seen.add(HOVER_PROPS[p]); rows.push({ name: HOVER_PROPS[p], prop: p, a, b });
    }
    // Wait for hover transitions to finish, then re-read the final values.
    const anims = el.getAnimations ? el.getAnimations() : [];
    if (anims.length && !waiting.has(el)) {
      waiting.add(el);
      Promise.all(anims.map((x) => x.finished.catch(() => {}))).then(() => { waiting.delete(el); if (lastHover.el === el) lastHover.dirty = true; schedule(); });
    }
    const res = rows.length ? { rows, anchor: m.anchor } : null;
    if (res) hoverCache.set(el, res); else hoverCache.delete(el);
    return res;
  }
  function chip(prop, value) {
    const c = h('span', 'hvc');
    if (COLOR_PROPS.test(prop)) {
      const col = parseColor(value);
      if (col) { const sw = h('span', 'sw'); const i = h('span', 'swi'); i.style.background = rgbaCss(col); sw.append(i); c.append(sw, h('span', 'hvt', hex(col) + (col.a < 1 ? ' ' + alphaPct(col) : '')), ICON.copy()); return copyable(c, hexCopy(col)); }
    }
    let txt = value;
    if (/px$/.test(value) && !/\s/.test(value)) txt = len(num(value));
    else if (prop === 'opacity') txt = pct(value);
    else if (prop === 'box-shadow' || prop === 'text-shadow') { const s = parseShadowList(value)[0]; txt = s ? fxSummary(s) : 'None'; }
    else if (value === 'none') txt = 'None';
    c.append(h('span', 'hvt', txt.length > 28 ? txt.slice(0, 27) + '…' : txt), ICON.copy());
    return copyable(c, value);
  }
  function hoverSection(el) {
    const d = hoverDiff(el); if (!d) return null;
    const s = section('Hover state', d.anchor === el ? ':hover' : ':hover on ' + d.anchor.tagName.toLowerCase());
    for (const r of d.rows) {
      const row = h('div', 'hvr'); row.append(h('span', 'pl', r.name));
      const vals = h('div', 'hvv'); vals.append(chip(r.prop, r.a), h('span', 'arr', '→'), chip(r.prop, r.b)); row.append(vals);
      s.append(row);
    }
    s.append(label('Default  →  on hover'));
    return s;
  }

  // ---- typography
  const WEIGHTS = [[100, 'Thin'], [200, 'Extra Light'], [300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'Semi Bold'], [700, 'Bold'], [800, 'Extra Bold'], [900, 'Black']];
  function weightName(w) { let best = WEIGHTS[3]; for (const p of WEIGHTS) if (Math.abs(p[0] - w) < Math.abs(best[0] - w)) best = p; return best[1]; }
  const family = (cs) => (splitTop(cs.fontFamily)[0] || '').replace(/^["']|["']$/g, '') || 'Default';
  function hAlignIdx(cs) {
    const a = cs.textAlign, rtl = cs.direction === 'rtl';
    if (a === 'center') return 1;
    if (a === 'justify') return 3;
    if (a === 'right' || (a === 'end' && !rtl) || (a === 'start' && rtl)) return 2;
    return 0;
  }
  function vAlignIdx(el, cs) {
    if (isFlex(cs)) {
      const v = /column/.test(cs.flexDirection) ? cs.justifyContent : cs.alignItems;
      if (/center/.test(v)) return 1; if (/end/.test(v)) return 2; return 0;
    }
    if (cs.display === 'table-cell') { if (cs.verticalAlign === 'middle') return 1; if (cs.verticalAlign === 'bottom') return 2; }
    if (isGrid(cs) && /center/.test(cs.alignItems)) return 1;
    return 0;
  }
  const trimmed = (cs) => { const t = (cs.getPropertyValue('text-box-trim') || '').trim(); return !!t && t !== 'none'; };
  function resizing(el, cs) {
    if (/nowrap|pre$/.test(cs.whiteSpace) || cs.textWrapMode === 'nowrap' || /^inline$/.test(cs.display)) return 'Auto width · no wrap';
    if (cs.height !== 'auto' && /hidden|clip/.test(cs.overflowY) && el.style && el.style.height) return 'Fixed size · wrap';
    return 'Auto height · wrap';
  }
  function truncate(cs) {
    const clamp = cs.webkitLineClamp || cs.getPropertyValue('line-clamp');
    if (clamp && clamp !== 'none' && num(clamp) > 0) return `${num(clamp)} line${num(clamp) > 1 ? 's' : ''}`;
    if (cs.textOverflow === 'ellipsis' && cs.overflowX !== 'visible') return '1 line';
    return null;
  }
  function letterSpacingPct(cs) {
    if (cs.letterSpacing === 'normal' || num(cs.letterSpacing) === 0) return null;
    return r2((num(cs.letterSpacing) / num(cs.fontSize)) * 100) + '%';
  }
  function paragraphSpacing(el, cs) {
    if (!/block|list-item/.test(cs.display)) return 0;
    const next = el.nextElementSibling;
    if (!next) return 0;
    return Math.max(num(cs.marginBottom), num(getComputedStyle(next).marginTop));
  }

  // ---------------------------------------------------------------- hit testing
  const ownNode = (n) => !n || n === host || (n.getRootNode && n.getRootNode() !== doc);
  function textAt(x, y) {
    let node = null;
    if (doc.caretPositionFromPoint) { const p = doc.caretPositionFromPoint(x, y); if (p) node = p.offsetNode; }
    else if (doc.caretRangeFromPoint) { const r = doc.caretRangeFromPoint(x, y); if (r) node = r.startContainer; }
    if (!node || node.nodeType !== 3 || !node.textContent.trim() || ownNode(node)) return null;
    const el = node.parentElement; if (!el) return null;
    const range = doc.createRange(); range.selectNodeContents(node);
    if (![...range.getClientRects()].some((r) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1)) return null;
    return { kind: 'text', node, el };
  }
  function spacingAt(container, x, y) {
    const kids = visibleKids(container); if (kids.length < 2) return null;
    let best = null;
    for (const a of kids) for (const b of kids) {
      if (a === b) continue;
      if (a.r.right <= x + 0.5 && x <= b.r.left + 0.5) {
        const t = Math.max(a.r.top, b.r.top), bt = Math.min(a.r.bottom, b.r.bottom);
        if (bt > t && y >= t && y <= bt) { const d = b.r.left - a.r.right; if (d > 0 && (!best || d < best.d)) best = { axis: 'x', a, b, d, t, bt }; }
      }
      if (a.r.bottom <= y + 0.5 && y <= b.r.top + 0.5) {
        const l = Math.max(a.r.left, b.r.left), rr = Math.min(a.r.right, b.r.right);
        if (rr > l && x >= l && x <= rr) { const d = b.r.top - a.r.bottom; if (d > 0 && (!best || d < best.d)) best = { axis: 'y', a, b, d, l, rr }; }
      }
    }
    if (!best) return null;
    const cs = getComputedStyle(container);
    best.kind = isGrid(cs) || (isFlex(cs) && best.axis === 'x') ? 'gutter' : 'section';
    best.container = container; best.kids = kids;
    return best;
  }

  // ---------------------------------------------------------------- overlay primitives
  function box(x, y, w, hh, cls, colorKey) {
    if (w <= 0 || hh <= 0) return null;
    const b = h('div', 'b ' + cls);
    b.style.left = x + 'px'; b.style.top = y + 'px'; b.style.width = w + 'px'; b.style.height = hh + 'px';
    if (colorKey) used.add(colorKey);
    layer.append(b); return b;
  }
  function pill(colorKey, x, y, nodes, center = true) {
    const p = h('div', 'lbl'); p.style.background = C[colorKey]; p.append(...nodes);
    p.style.left = x + 'px'; p.style.top = y + 'px'; if (center) p.style.transform = 'translate(-50%,-50%)';
    used.add(colorKey); layer.append(p); return p;
  }
  /** Tinted area with its value written in the middle (when there is room). */
  function zone(x, y, w, hh, colorKey, value) {
    const b = box(x, y, w, hh, 'z-' + colorKey, colorKey);
    if (b && value != null && (w >= 14 || hh >= 14)) pill(colorKey, x + w / 2, y + hh / 2, [h('span', null, r2(value))]);
    return b;
  }
  function hline(x1, x2, y) {
    const w = x2 - x1; if (w < 1) return;
    const l = h('div', 'mh'); l.style.left = x1 + 'px'; l.style.top = Math.round(y) + 'px'; l.style.width = w + 'px'; layer.append(l);
    pill('distance', x1 + w / 2, y - 11, [h('span', null, r2(w))]);
  }
  function vline(x, y1, y2) {
    const hh = y2 - y1; if (hh < 1) return;
    const l = h('div', 'mv'); l.style.left = Math.round(x) + 'px'; l.style.top = y1 + 'px'; l.style.height = hh + 'px'; layer.append(l);
    const p = pill('distance', x + 6, y1 + hh / 2 - 8, [h('span', null, r2(hh))], false); return p;
  }
  function sizePill(r) {
    const below = r.bottom + 6 + 18 < innerHeight;
    const p = pill('bounds', r.center != null ? r.center : r.left + r.width / 2, below ? r.bottom + 6 : Math.max(2, r.top - 22), [h('span', 'k', 'W'), h('span', null, r2(r.width)), h('span', 'k k2', 'H'), h('span', null, r2(r.height))]);
    p.style.transform = 'translateX(-50%)';
  }
  /** Distance to the parent's edges (Figma's measure), drawn together with inspect. */
  function measureToParent(el, r) {
    const p = el.parentElement; if (!p || p === doc.documentElement || p === doc.body) return;
    const pr = p.getBoundingClientRect();
    if (pr.width <= r.width + 1 && pr.height <= r.height + 1) return;
    const o = box(pr.left, pr.top, pr.width, pr.height, 'nb', 'distance');
    if (o) o.style.outlineColor = C.distance;
    const cy = r.top + r.height / 2, cx = r.left + r.width / 2;
    hline(pr.left, r.left, cy); hline(r.right, pr.right, cy); vline(cx, pr.top, r.top); vline(cx, r.bottom, pr.bottom);
  }

  // ---------------------------------------------------------------- renderers
  const hasVisual = (cs) => {
    const bg = parseColor(cs.backgroundColor);
    return (bg && bg.a > 0) || cs.backgroundImage !== 'none' || cs.boxShadow !== 'none' ||
      sides.some((s) => num(cs['border' + s + 'Width']) > 0 && cs['border' + s + 'Style'] !== 'none');
  };
  /** A transparent, horizontally centred (margin: auto) box that is the only child of its parent. */
  function isCentredWrapper(w) {
    const p = w && w.parentElement;
    if (!p || p === doc.body || p === doc.documentElement) return false;
    const cs = getComputedStyle(w);
    const ml = num(cs.marginLeft), mr = num(cs.marginRight);
    if (!(ml > 0.5 && Math.abs(ml - mr) < 1) || hasVisual(cs)) return false;
    const kids = visibleKids(p);
    return kids.length === 1 && kids[0].el === w;
  }
  /**
   * Designers draw "section + centred container" as ONE Figma frame.
   * Returns { frame, inner } when the hovered element is either half of that pair.
   */
  function figmaFrame(el) {
    if (isCentredWrapper(el)) return { frame: el.parentElement, inner: el };
    const kids = visibleKids(el);
    if (kids.length === 1 && isCentredWrapper(kids[0].el)) return { frame: el, inner: kids[0].el };
    return null;
  }
  /** Width the vertical scrollbar steals from full-width elements (Figma frames include it). */
  const scrollbarW = () => Math.max(0, innerWidth - doc.documentElement.clientWidth);

  function renderElement(hovered) {
    const pair = figmaFrame(hovered);
    const el = pair ? pair.frame : hovered;
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    focusRect = { left: r.left, top: r.top, right: r.right, bottom: r.bottom + 22 };
    const m = box4(cs, 'margin'), b = box4(cs, 'border'), cssP = box4(cs, 'padding');
    const inner = pair ? pair.inner : el;
    const ics = pair ? getComputedStyle(inner) : cs;
    const gaps = childGaps(inner, ics);

    // Figma padding (as drawn on this screen)
    let p = cssP, note = null;
    if (pair) {
      const im = box4(ics, 'margin'), ip = box4(ics, 'padding'), ib = box4(ics, 'border');
      p = cssP.map((v, i) => r2(v + Math.max(0, im[i]) + ip[i] + ib[i]));
      note = `One Figma frame: ${selector(el)} + ${selector(inner)} (centred container)`;
    } else {
      // CSS padding + children's own side margins (alignment is NOT padding)
      const kids = visibleKids(el);
      if (kids.length) {
        const flow = isFlex(cs) || isGrid(cs) || nz(cssP[0]) || nz(b[0]); // vertical child margins collapse otherwise
        const extra = [0, 1, 2, 3].map((i) => {
          if ((i === 0 || i === 2) && !flow) return 0;
          return Math.max(0, Math.min(...kids.map((k) => num(getComputedStyle(k.el)['margin' + sides[i]]))));
        });
        if (extra.some(nz)) { p = cssP.map((v, i) => r2(v + extra[i])); note = 'Includes child margin · CSS padding ' + cssP.map(r2).join(' ') + 'px'; }
      }
    }
    // Figma frames include the scrollbar: a full-width section is 1920, not 1905.
    const sb = scrollbarW(), fullBleed = sb > 0 && r.width >= doc.documentElement.clientWidth - 1;
    const showW = fullBleed ? r.width + sb : r.width;
    let showP = p;
    if (fullBleed && Math.abs(p[1] - p[3]) < 1 && p[1] > cssP[1] + 0.5) showP = p.map((v, i) => (i % 2 ? r2(v + sb / 2) : v));

    // overlays: margin (amber), padding (purple), gutters (pink), bounds (blue), distance (red)
    zone(r.left - m[3], r.top - m[0], r.width + m[1] + m[3], m[0], 'margin', m[0]);
    zone(r.left - m[3], r.bottom, r.width + m[1] + m[3], m[2], 'margin', m[2]);
    zone(r.left - m[3], r.top, m[3], r.height, 'margin', m[3]);
    zone(r.right, r.top, m[1], r.height, 'margin', m[1]);
    const L = r.left + b[3], T = r.top + b[0], W = r.width - b[1] - b[3], H = r.height - b[0] - b[2];
    zone(L, T, W, p[0], 'padding', showP[0]); zone(L, T + H - p[2], W, p[2], 'padding', showP[2]);
    zone(L, T + p[0], p[3], H - p[0] - p[2], 'padding', showP[3]); zone(L + W - p[1], T + p[0], p[1], H - p[0] - p[2], 'padding', showP[1]);
    for (const g of gaps.slice(0, 40)) zone(g.x, g.y, g.w, g.h, 'gutter', g.axis === 'x' ? g.w : g.h);
    const bnd = box(r.left, r.top, r.width, r.height, 'bounds', 'bounds');
    if (bnd) bnd.style.borderRadius = cs.borderRadius;
    sizePill({ left: r.left, top: r.top, bottom: r.bottom, width: showW, height: r.height, center: r.left + r.width / 2 });
    measureToParent(el, r);

    // tooltip — only properties that exist
    const t = [];
    const hd = h('div', 'hd'); hd.append(copyable(h('span', 'tag', el.tagName.toLowerCase()), selector(el)), copyable(h('span', 'sel', selector(el)), selector(el)), sizeNode(showW, r.height));
    t.push(hd, divider());
    const lay = section('Layout', layoutMeta(ics));
    lay.append(row(field('W', len(showW)), field('H', len(r.height))));
    if (showP.some(nz)) {
      lay.append(label('Padding', C.padding));
      lay.append(...paddingFields(showP));
    }
    lay.append(...gutterRows(inner, ics, gaps));
    lay.append(...spacingRows(m, 'Margin', C.margin));
    t.push(lay);

    const ap = section('Appearance'); const items = [];
    if (num(cs.opacity) < 1) items.push(field('◐', pct(cs.opacity)));
    const rad = radii(cs, r);
    const sameRad = allEqual(rad);
    if (rad.some(nz) && sameRad) items.push(field('⌜', len(rad[0])));
    if (items.length) ap.append(row(...items, ...(items.length === 1 ? [spacer()] : [])));
    if (rad.some(nz) && !sameRad) ap.append(...grid4(CORNER_ICON, rad, [0, 1, 3, 2]));
    const sm = smoothing(cs);
    if (sm) { const x = h('div', 'pr'); const lab = h('span', 'pl', 'Corner smoothing'); x.append(lab, copyable(h('span', 'badge', sm), sm)); ap.append(x); }
    if (ap.children.length > 1) t.push(ap);

    const own = ownImages(el, cs);
    const fills = [...own.map(imageRow), ...fillsOf(el, cs)];
    if (fills.length) { const f = section('Fill', fills.length > 1 ? fills.length + ' layers' : ''); f.append(...fills); t.push(f); }
    const sk = strokesSection(el, cs); if (sk) t.push(sk);
    const fx = effectsSection(el, cs, false); if (fx) t.push(fx);
    const hv = hoverSection(hovered); if (hv) t.push(hv);
    if (pinned) {
      const ownKeys = new Set(own.map((o) => o.url || o.node));
      const inside = innerImages(el).filter((o) => !ownKeys.has(o.url || o.node));
      if (inside.length) { const s = section('Images inside', String(inside.length)); s.append(...inside.map(imageRow)); t.push(s); }
    } else {
      const n = countInnerImages(el);
      if (n) { const s = section('Images inside', String(n)); s.append(h('div', 'lb', 'Click to pin, then copy them at original size')); t.push(s); }
    }
    t.push(divider(), footer());
    return t;
  }

  function renderText(info) {
    const { el, node } = info; const cs = getComputedStyle(el);
    const range = doc.createRange(); range.selectNodeContents(node);
    const r = el.childNodes.length === 1 ? el.getBoundingClientRect() : range.getBoundingClientRect();
    focusRect = { left: r.left, top: r.top, right: r.right, bottom: r.bottom + 22 };
    for (const lr of range.getClientRects()) box(lr.left, lr.top, lr.width, lr.height, 'txt', 'bounds');
    box(r.left, r.top, r.width, r.height, 'bounds', 'bounds');
    sizePill(r);
    measureToParent(el, r);

    const t = [];
    const hd = h('div', 'hd'); hd.append(sizeNode(r.width, r.height)); t.push(hd, divider());
    const ty = section('Typography', el.tagName.toLowerCase());
    const w = num(cs.fontWeight) || 400; const wName = weightName(w) + (cs.fontStyle === 'italic' ? ' Italic' : '');
    ty.append(valueBox(family(cs), '', family(cs)));
    ty.append(row(valueBox(wName, String(w), `${wName} (${w})`), valueBox(len(num(cs.fontSize)), '')));
    // Spacing values that exist, laid out two per row (label above each field)
    const ls = letterSpacingPct(cs), ps = paragraphSpacing(el, cs);
    const metrics = [['Line height', field('A↕', cs.lineHeight === 'normal' ? 'Auto' : len(num(cs.lineHeight)))]];
    if (ls) metrics.push(['Letter spacing', field('|A|', ls)]);
    if (nz(ps)) metrics.push(['Paragraph spacing', field('¶', len(ps))]);
    for (let i = 0; i < metrics.length; i += 2) {
      const pair = metrics.slice(i, i + 2);
      ty.append(row(...pair.map(([l]) => label(l))), row(...pair.map(([, f]) => f)));
    }
    const hi = hAlignIdx(cs), vi = vAlignIdx(el, cs);
    ty.append(label('Alignment'), row(seg(hi === 3 ? H_ALIGN : H_ALIGN.slice(0, 3), hi, H_NAMES), seg(V_ALIGN, vi, V_NAMES)));
    t.push(ty);
    const tb = section('Text box');
    if (trimmed(cs)) tb.append(prop('Vertical trim', 'Cap height to baseline', null, false));
    const tr = truncate(cs); if (tr) tb.append(prop('Truncate text', tr, null, false));
    if (tb.children.length > 1) t.push(tb); // only when trim or truncation is actually set
    const f = section('Fill');
    const c = parseColor(cs.color); if (c) f.append(colorRow(c));
    if (num(cs.opacity) < 1) f.append(prop('Layer opacity', pct(cs.opacity)));
    t.push(f);
    const fx = effectsSection(el, cs, true); if (fx) t.push(fx);
    const hv = hoverSection(el); if (hv) t.push(hv);
    t.push(divider(), footer());
    return t;
  }

  function renderSpacing(g) {
    const { a, b, container, axis } = g; const cs = getComputedStyle(container);
    const cr = container.getBoundingClientRect();
    const as = getComputedStyle(a.el), bs = getComputedStyle(b.el);
    if (axis === 'x') { box(a.r.right, g.t, g.d, g.bt - g.t, 'z-gutter strong', 'gutter'); pill('gutter', a.r.right + g.d / 2, my, [h('span', null, r2(g.d))]); }
    else { box(g.l, a.r.bottom, g.rr - g.l, g.d, 'z-gutter strong', 'gutter'); pill('gutter', mx, a.r.bottom + g.d / 2, [h('span', null, r2(g.d))]); }
    focusRect = axis === 'x' ? { left: a.r.right - 20, top: g.t, right: b.r.left + 20, bottom: g.bt } : { left: mx - 20, top: a.r.bottom - 10, right: mx + 30, bottom: b.r.top + 10 };
    for (const k of [a, b]) { const o = box(k.r.left, k.r.top, k.r.width, k.r.height, 'nb', null); if (o) o.style.outlineColor = C.gutter; }
    // distance from the content to the container edges, on all four sides
    const bw = box4(cs, 'border');
    const inner = { left: cr.left + bw[3], top: cr.top + bw[0], right: cr.right - bw[1], bottom: cr.bottom - bw[2] };
    const u = g.kids.reduce((o, k) => ({ left: Math.min(o.left, k.r.left), top: Math.min(o.top, k.r.top), right: Math.max(o.right, k.r.right), bottom: Math.max(o.bottom, k.r.bottom) }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
    const around = [u.top - inner.top, inner.right - u.right, inner.bottom - u.bottom, u.left - inner.left].map((v) => Math.max(0, v));
    const pick = (fn) => g.kids.reduce((p, k) => (fn(k, p) ? k : p));
    const first = pick((k, p) => k.r.left < p.r.left), last = pick((k, p) => k.r.right > p.r.right);
    const topK = pick((k, p) => k.r.top < p.r.top), botK = pick((k, p) => k.r.bottom > p.r.bottom);
    hline(inner.left, u.left, first.r.top + first.r.height / 2);
    hline(u.right, inner.right, last.r.top + last.r.height / 2);
    vline(topK.r.left + topK.r.width / 2, inner.top, u.top);
    vline(botK.r.left + botK.r.width / 2, u.bottom, inner.bottom);

    const t = [];
    const kindName = g.kind === 'gutter' ? 'Gutter' : 'Section gap';
    const hd = h('div', 'gh');
    hd.append(h('span', 'tt', kindName), h('span', 'tm', isFlex(cs) ? 'Auto layout' : isGrid(cs) ? 'Grid' : 'Block flow'));
    t.push(hd);
    t.push(prop(kindName, len(g.d), C.gutter));
    t.push(...spacingRows(around, 'Margin', C.distance));
    const am = axis === 'x' ? num(as.marginRight) : num(as.marginBottom);
    const bm = axis === 'x' ? num(bs.marginLeft) : num(bs.marginTop);
    if (nz(am)) t.push(prop(axis === 'x' ? 'Left item margin' : 'Above item margin', len(am), C.margin));
    if (nz(bm)) t.push(prop(axis === 'x' ? 'Right item margin' : 'Below item margin', len(bm), C.margin));
    t.push(footer(true));
    return t;
  }

  function build(info) {
    layer.replaceChildren(); tip.replaceChildren(); used = new Set(); dotted = new Set(); imgItems = [];
    if (info.kind === 'text') return info.node.isConnected ? renderText(info) : null;
    if (info.kind === 'gutter' || info.kind === 'section') return info.container.isConnected ? renderSpacing(info) : null;
    return info.el.isConnected ? renderElement(info.el) : null;
  }
  function render(info) {
    if (!info) { layer.replaceChildren(); tip.replaceChildren(); tip.hidden = true; return; }
    compact = false;
    let parts = build(info);
    if (!parts) { cur = null; tip.hidden = true; return; }
    tip.className = 'tip' + (info.kind === 'gutter' || info.kind === 'section' ? ' small' : '') + (pinned ? ' pinned' : '');
    tip.append(...parts); tip.hidden = false;
    const vw = innerWidth, vh = innerHeight;
    if (tip.scrollHeight > vh - 16) { compact = true; parts = build(info); tip.append(...parts); }
    if (pinned && tipPos) { tip.style.left = tipPos.x + 'px'; tip.style.top = tipPos.y + 'px'; return; }
    const tw = tip.offsetWidth, th = Math.min(tip.offsetHeight, vh - 16), r = focusRect, M = 12;
    const fitsX = (x) => x >= 8 && x + tw <= vw - 8;
    const clampY = (y) => Math.min(Math.max(8, y), vh - 8 - th);
    let x, y;
    if (r && fitsX(r.right + M)) { x = r.right + M; y = clampY(my - 24); }
    else if (r && fitsX(r.left - M - tw)) { x = r.left - M - tw; y = clampY(my - 24); }
    else if (r && r.bottom + 28 + th <= vh - 8) { x = Math.min(Math.max(8, mx - tw / 2), vw - 8 - tw); y = r.bottom + 28; }
    else if (r && r.top - 28 - th >= 8) { x = Math.min(Math.max(8, mx - tw / 2), vw - 8 - tw); y = r.top - 28 - th; }
    else { x = mx + 18; if (x + tw > vw - 8) x = Math.max(8, mx - 18 - tw); y = clampY(my + 18); }
    tip.style.left = x + 'px'; tip.style.top = y + 'px'; tipPos = { x, y };
  }

  // ---------------------------------------------------------------- update loop
  function schedule() { if (active && !raf) raf = requestAnimationFrame(update); }
  function update() {
    raf = 0; if (!active) return;
    if (pinned && cur) { render(cur); return; }
    if (mx < 0) return;
    const el = doc.elementFromPoint(mx, my);
    if (!el || ownNode(el) || el === doc.documentElement) { cur = null; render(null); return; }
    const info = textAt(mx, my) || spacingAt(el, mx, my) || { kind: 'element', el };
    cur = info; render(info);
  }

  // ---------------------------------------------------------------- copy
  function cssFor(info) {
    if (!info) return '';
    const el = info.el || info.container; const cs = getComputedStyle(el);
    const lines = []; const add = (k, v) => lines.push(`${k}: ${v};`);
    if (info.kind === 'text') {
      add('font-family', cs.fontFamily); add('font-weight', cs.fontWeight); add('font-size', cs.fontSize);
      add('line-height', cs.lineHeight); if (cs.letterSpacing !== 'normal') add('letter-spacing', cs.letterSpacing);
      add('text-align', cs.textAlign); add('color', cs.color);
    } else if (info.kind === 'gutter' || info.kind === 'section') {
      add(info.kind === 'gutter' ? 'gap' : 'margin-block', len(info.d));
    } else {
      const r = el.getBoundingClientRect();
      add('width', len(r.width)); add('height', len(r.height));
      if (box4(cs, 'padding').some(nz)) add('padding', cs.padding);
      if (isFlex(cs) || isGrid(cs)) { add('display', cs.display); if (cs.gap !== 'normal') add('gap', cs.gap); if (isFlex(cs)) add('flex-direction', cs.flexDirection); }
      if (cs.borderRadius !== '0px') add('border-radius', cs.borderRadius);
      const bg = parseColor(cs.backgroundColor); if (bg && bg.a) add('background', cs.backgroundColor);
      if (cs.backgroundImage !== 'none') add('background-image', cs.backgroundImage);
      if (num(cs.borderTopWidth)) add('border', `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`);
      if (cs.boxShadow !== 'none') add('box-shadow', cs.boxShadow);
      if (cs.filter !== 'none') add('filter', cs.filter);
      if ((cs.backdropFilter || 'none') !== 'none') add('backdrop-filter', cs.backdropFilter);
      if (cs.opacity !== '1') add('opacity', cs.opacity);
    }
    return lines.join('\n');
  }
  async function writeClipboard(txt) {
    try { await navigator.clipboard.writeText(txt); return true; }
    catch {
      try {
        const ta = doc.createElement('textarea'); ta.value = txt; ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'; doc.documentElement.append(ta); ta.select();
        const ok = doc.execCommand('copy'); ta.remove(); return ok;
      } catch { return false; }
    }
  }
  async function copy(txt, what) {
    if (!txt) return;
    const ok = await writeClipboard(txt);
    showToast(ok ? 'Copied ' + (what || txt) : 'This page blocked copying');
  }
  /** The site blocks image reads: offer the one-time optional permission (opens a small Bluffy Bee window). */
  function askImagePermission() {
    if (!toast) return;
    clearTimeout(toastTimer);
    toast.replaceChildren(h('span', null, 'This site blocks copying images.'));
    const b = h('button', 'tbtn', 'Allow image copying');
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); chrome.runtime.sendMessage({ type: 'bluffy:ask-image-permission' }).catch(() => {}); toast.hidden = true; toast.classList.remove('ask'); });
    toast.append(b); toast.classList.add('ask'); toast.hidden = false;
    toastTimer = setTimeout(() => { if (toast) { toast.hidden = true; toast.classList.remove('ask'); } }, 8000);
  }
  function showToast(msg) {
    if (toast) toast.classList.remove('ask');
    if (!toast) return;
    toast.textContent = msg.length > 60 ? msg.slice(0, 59) + '…' : msg; toast.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { if (toast) toast.hidden = true; }, 1400);
  }

  // ---------------------------------------------------------------- events
  const isEditable = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  const fromUi = (e) => e.target === host; // events inside our (closed) shadow UI are retargeted to the host
  function onMove(e) { mx = e.clientX; my = e.clientY; if (!pinned) schedule(); }
  function onScroll() { schedule(); }
  function onKeyDown(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (pinned) { pinned = false; tipPos = null; schedule(); } else off(); return; }
    if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditable(e.target)) { e.preventDefault(); e.stopPropagation(); copy(cssFor(cur), 'CSS'); }
  }
  function swallow(e) { if (!e.isTrusted || fromUi(e)) return; e.preventDefault(); e.stopImmediatePropagation(); }
  function onClick(e) {
    if (!e.isTrusted || fromUi(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    mx = e.clientX; my = e.clientY;
    if (pinned) { pinned = false; tipPos = null; update(); return; } // click elsewhere: release
    update(); pinned = !!cur; if (cur) render(cur);
  }
  function onTipClick(e) {
    e.preventDefault(); e.stopPropagation();
    const a = e.target.closest ? e.target.closest('[data-act]') : null;
    if (a) { a.classList.add('done'); setTimeout(() => a.classList.remove('done'), 700); imageAction(a.dataset.act, imgItems[+a.dataset.i]); return; }
    const t = e.target.closest ? e.target.closest('[data-copy]') : null;
    if (!t) return;
    t.classList.add('done'); setTimeout(() => t.classList.remove('done'), 700);
    copy(t.dataset.copy);
  }
  const OPTS = { capture: true };
  const PASSIVE = { capture: true, passive: true };
  const SWALLOWED = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'auxclick', 'dblclick', 'contextmenu'];

  // ---------------------------------------------------------------- lifecycle
  const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.layer,.ui{position:fixed;inset:0;pointer-events:none;font:11px/16px Inter,"SF Pro Text",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;color:#fff;letter-spacing:0}
.b{position:fixed}
.bounds{box-shadow:inset 0 0 0 1.5px ${C.bounds}}
.z-padding{background:rgba(151,71,255,.22)}
.z-gutter{background:repeating-linear-gradient(-45deg,rgba(255,79,163,.28) 0 4px,rgba(255,79,163,.12) 4px 8px)}
.z-gutter.strong{background:repeating-linear-gradient(-45deg,rgba(255,79,163,.45) 0 4px,rgba(255,79,163,.2) 4px 8px)}
.z-margin{background:rgba(255,166,41,.18)}
.nb{outline:1px dashed ${C.distance}}
.txt{background:rgba(13,153,255,.14)}
.lbl{position:fixed;padding:1px 5px;border-radius:3px;font-size:10px;line-height:14px;font-weight:600;white-space:nowrap;color:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25)}
.lbl .k{opacity:.72;margin-right:3px}.lbl .k2{margin-left:6px}
.mh{position:fixed;height:1px;background:${C.distance}}
.mh::before,.mh::after{content:"";position:absolute;top:-4px;width:1px;height:9px;background:${C.distance}}.mh::before{left:0}.mh::after{right:0}
.mv{position:fixed;width:1px;background:${C.distance}}
.mv::before,.mv::after{content:"";position:absolute;left:-4px;height:1px;width:9px;background:${C.distance}}.mv::before{top:0}.mv::after{bottom:0}
.tip{position:fixed;width:336px;max-height:calc(100vh - 16px);overflow:hidden;background:#1E1E1E;border:1px solid #3A3A3A;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:12px;box-shadow:0 12px 32px rgba(0,0,0,.45),0 2px 6px rgba(0,0,0,.3)}
.tip.small{width:264px;gap:8px;padding:10px 12px}
.tip.pinned{pointer-events:auto;border-color:#0D99FF;overflow:auto}
.tip[hidden],.toast[hidden]{display:none}
.hd{display:flex;align-items:center;gap:6px;min-width:0}
.tag{padding:1px 5px;border-radius:4px;background:rgba(151,71,255,.2);color:#B48CFF;font-weight:600;flex:none}
.sel{flex:1;min-width:0;color:#B3B3B3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sz{color:#0D99FF;font-weight:500;white-space:nowrap;flex:none}.sz .k{color:#7A7A7A;margin-right:3px}.sz .k2{margin-left:8px}
.dv{height:1px;background:#3A3A3A;flex:none}
.sec{display:flex;flex-direction:column;gap:6px}
.st{display:flex;justify-content:space-between;gap:8px}.tt{font-weight:600}.tm{color:#7A7A7A;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row{display:flex;gap:6px}.row>*{flex:1 1 0;min-width:0}
.lb{display:flex;align-items:center;gap:5px;font-size:10px;line-height:14px;color:#7A7A7A}
.ld{display:inline-block;width:7px;height:7px;border-radius:2px;flex:none;margin-right:5px}
.lb .ld{margin-right:0}
.sp{height:24px}
.f,.dd,.cr{display:flex;align-items:center;height:24px;background:#2C2C2C;border-radius:5px;min-width:0}
.f{gap:6px;padding:0 6px 0 8px}.p{color:#7A7A7A;flex:none;display:flex;align-items:center}
.v{flex:1;min-width:0;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dd{gap:4px;padding:0 6px 0 8px}.dd .m{color:#7A7A7A;flex:none;margin-right:4px}
.cr{gap:8px;padding:0 6px 0 6px}.op{color:#B3B3B3;flex:none}
.sw{position:relative;width:14px;height:14px;border-radius:3px;flex:none;overflow:hidden;background:conic-gradient(#ccc 25%,#fff 0 50%,#ccc 0 75%,#fff 0) 0 0/6px 6px}
.swi{position:absolute;inset:0;background-size:cover}.sw::after{content:"";position:absolute;inset:0;border-radius:3px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}
.pr{display:flex;align-items:center;gap:8px;min-height:18px;border-radius:4px}.pl{display:flex;align-items:center;flex:1;color:#B3B3B3;white-space:nowrap}
.pv{font-weight:500;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:62%}
.badge{padding:2px 6px;border-radius:4px;background:rgba(13,153,255,.16);color:#0D99FF;font-size:10px;line-height:14px;font-weight:500}
.seg{display:flex;padding:1px;background:#2C2C2C;border-radius:5px}.seg>span{flex:1;height:22px;display:flex;align-items:center;justify-content:center;border-radius:4px}
.seg>.on{background:#383838;box-shadow:inset 0 0 0 1px rgba(255,255,255,.08)}
.fx{display:flex;flex-direction:column;gap:6px}
.fxc{display:flex;align-items:center;gap:6px;height:24px;padding:0 6px;background:#2C2C2C;border-radius:5px;font-weight:500}.fxc .n{flex:1}
.fxd{display:flex;flex-direction:column;gap:6px;padding-left:8px;border-left:1px solid #3A3A3A}
.ci{flex:none;opacity:.6;width:14px;height:14px}

.pinned .cp{cursor:pointer}
.pinned .cp:hover{background-color:#383838}
.pinned .pr.cp:hover,.pinned .sz.cp:hover,.pinned .sel.cp:hover{background-color:transparent}
.pinned .cp:hover .ci{opacity:1}
.pinned .pr.cp:hover .pv,.pinned .sel.cp:hover,.pinned .sz.cp:hover{color:#0D99FF}

.cp.done{box-shadow:inset 0 0 0 1px #14AE5C}
.ftw{display:flex;flex-direction:column;gap:8px}
.legend{display:flex;flex-wrap:wrap;gap:4px 10px;color:#B3B3B3;font-size:10px;line-height:14px}.li{display:flex;align-items:center}
.ft{display:flex;justify-content:space-between;color:#7A7A7A;font-size:10px;line-height:14px;white-space:nowrap}.pin{color:#0D99FF}
.gh{display:flex;align-items:center;gap:6px}.gh .tt{flex:1}.dot{width:8px;height:8px;border-radius:2px}
.hvr{display:flex;flex-direction:column;gap:4px}
.hvv{display:flex;align-items:center;gap:6px}.hvv .arr{color:#7A7A7A;flex:none}
.hvc{flex:1 1 0;min-width:0;display:flex;align-items:center;gap:6px;height:24px;padding:0 8px 0 6px;background:#2C2C2C;border-radius:5px;font-weight:500;white-space:nowrap;overflow:hidden}
.hvc .hvt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.pinned .imr{cursor:pointer}.pinned .imr:hover{background:#333}
.imr{display:flex;align-items:center;gap:8px;min-height:40px;padding:6px;background:#2C2C2C;border-radius:6px}
.th{width:28px;height:28px;border-radius:4px;overflow:hidden;flex:none;display:flex;align-items:center;justify-content:center;font-size:8px;font-weight:600;color:#B3B3B3;background:conic-gradient(#3a3a3a 25%,#2a2a2a 0 50%,#3a3a3a 0 75%,#2a2a2a 0) 0 0/8px 8px}
.th img{width:100%;height:100%;object-fit:cover;display:block}
.imi{flex:1;min-width:0;display:flex;flex-direction:column}.ims{color:#7A7A7A;font-size:10px;line-height:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ib{width:24px;height:24px;flex:none;display:flex;align-items:center;justify-content:center;border-radius:4px;opacity:.5}
.ib.primary{background:#0D99FF;opacity:.5}.pinned .ib{opacity:1;cursor:pointer}.pinned .ib:hover{background:#383838}.pinned .ib.primary:hover{background:#0B85DE}.ib.done{box-shadow:inset 0 0 0 1px #14AE5C}
.toast.ask{pointer-events:auto;display:flex;align-items:center;gap:12px;overflow:visible}.tbtn{font:inherit;font-weight:600;border:0;border-radius:6px;padding:5px 10px;background:#0D99FF;color:#fff;cursor:pointer}.tbtn:hover{background:#0B85DE}
.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);max-width:80vw;background:#1E1E1E;border:1px solid #3A3A3A;border-radius:8px;padding:8px 12px;font-weight:500;box-shadow:0 8px 24px rgba(0,0,0,.4);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;
  function on() {
    if (active) return;
    active = true; pinned = false; tipPos = null;
    host = doc.createElement('bluffy-bee');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:block;';
    root = host.attachShadow({ mode: EXT ? 'closed' : 'open' }); // open only on the local demo page, for testing
    try { const sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); root.adoptedStyleSheets = [sheet]; }
    catch { const s = doc.createElement('style'); s.textContent = CSS; root.append(s); }
    layer = h('div', 'layer'); const ui = h('div', 'ui');
    tip = h('div', 'tip'); tip.hidden = true; tip.addEventListener('click', onTipClick);
    for (const t of ['mousedown', 'pointerdown']) tip.addEventListener(t, (e) => e.stopPropagation());
    toast = h('div', 'toast'); toast.hidden = true;
    ui.append(tip, toast); root.append(layer, ui);
    doc.documentElement.append(host);
    addEventListener('mousemove', onMove, PASSIVE);
    addEventListener('scroll', onScroll, PASSIVE);
    addEventListener('resize', onScroll, PASSIVE);
    addEventListener('keydown', onKeyDown, OPTS);
    addEventListener('click', onClick, OPTS);
    for (const t of SWALLOWED) addEventListener(t, swallow, OPTS);
    notify(); schedule();
    showToast('Bluffy Bee on · Esc to exit');
  }
  function off() {
    if (!active) return;
    active = false; pinned = false; cur = null;
    if (raf) cancelAnimationFrame(raf); raf = 0;
    removeEventListener('mousemove', onMove, PASSIVE);
    removeEventListener('scroll', onScroll, PASSIVE);
    removeEventListener('resize', onScroll, PASSIVE);
    removeEventListener('keydown', onKeyDown, OPTS);
    removeEventListener('click', onClick, OPTS);
    for (const t of SWALLOWED) removeEventListener(t, swallow, OPTS);
    clearTimeout(toastTimer);
    if (host) host.remove();
    host = root = layer = tip = toast = null;
    notify();
  }
  function notify() { if (EXT) chrome.runtime.sendMessage({ type: 'bluffy:state', active }).catch(() => {}); }

  if (EXT) {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (!sender || sender.id !== chrome.runtime.id || !msg) return;
      if (msg.type === 'bluffy:toggle') { active ? off() : on(); reply({ active }); }
      else if (msg.type === 'bluffy:status') reply({ active });
    });
  } else {
    on(); // local demo page only
    globalThis.__bluffyTest = (x, y, pin) => { mx = x; my = y; if (pin) { pinned = false; update(); pinned = true; render(cur); } else { pinned = false; update(); } }; // tests without animation frames
    globalThis.__bluffyImages = () => imgItems.map((i) => ({ kind: i.kind, url: i.url, w: i.w, h: i.h }));
    globalThis.__bluffyPng = async (i) => { const b = await pngBlob(imgItems[i]); return { type: b.type, size: b.size, w: imgItems[i].w, h: imgItems[i].h }; };
  }
})();
