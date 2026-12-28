(() => {
  'use strict';
  const M = window.CODE_UML;
  const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
  const $ = (id) => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';
  const world = $('world');
  const canvas = $('canvas');

  // ---- model lookups
  const nodes = new Map(M.nodes.map((n) => [n.id, n]));
  const files = new Map(M.files.map((f) => [f.path, { ...f, items: [], fnCount: 0 }]));
  const members = new Map();
  const outOf = new Map();
  const into = new Map();
  const push = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  for (const n of M.nodes) {
    const f = files.get(n.file);
    f.items.push(n);
    if (n.type === 'function' && !n.topLevel) f.fnCount++;
    if (n.owner) push(members, n.owner, n);
  }
  for (const e of M.edges) { push(outOf, e.from, e); push(into, e.to, e); }
  const overriddenBy = new Map();
  for (const n of M.nodes) if (n.overrides) push(overriddenBy, n.overrides, n);
  const base = (p) => p.split('/').pop();
  const dir = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const fnTotal = [...files.values()].reduce((a, f) => a + f.fnCount, 0);
  const plural = (n, w, many = w + 's') => `${n} ${n === 1 ? w : many}`;

  // Very large projects start as folders; pick the depth that gives a readable number of them.
  const folderOf = new Map();
  if (files.size > 120) {
    let best = null;
    for (let d = 1; d < 9; d++) {
      const m = new Map([...files.keys()].map((p) => [p, dir(p).split('/').slice(0, d).join('/') || '(root)']));
      const count = new Set(m.values()).size;
      if (!best || count <= 45) best = m;
      if (count > 45) break;
    }
    for (const [k, v] of best) folderOf.set(k, v);
  }

  const saved = vscode?.getState() || {};
  const state = {
    mode: M.focus ? 'file' : 'project', file: M.focus || null, fn: null, sel: null, depth: 1,
    open: new Set(fnTotal <= 80 ? files.keys() : []), openFolders: new Set(),
    hide: new Set(saved.hide || []),
  };
  const keepView = () => vscode?.setState({ request: M.request, hide: [...state.hide], mode: state.mode, file: state.file, fn: state.fn, sel: state.sel, depth: state.depth, open: [...state.open], openFolders: [...state.openFolders] });
  if (saved.request && saved.request === M.request) { // refreshed after a save: stay where the user was
    const ok = (id) => nodes.has(id) || (id?.startsWith('file:') && files.has(id.slice(5)));
    if (saved.mode === 'project' || (saved.mode === 'file' && files.has(saved.file)) || (saved.mode === 'function' && nodes.has(saved.fn))) {
      Object.assign(state, { mode: saved.mode, file: files.has(saved.file) ? saved.file : null, fn: nodes.has(saved.fn) ? saved.fn : null, sel: ok(saved.sel) ? saved.sel : null, depth: saved.depth, open: new Set(saved.open.filter((p) => files.has(p))), openFolders: new Set(saved.openFolders) });
    }
  } else if (M.start && nodes.has(M.start)) Object.assign(state, { mode: 'function', fn: M.start, sel: M.start, file: nodes.get(M.start).file });

  const REL = [
    ['call', 'Calls'], ['creates', 'Creates'], ['ref', 'Passes as callback'], ['extends', 'Inherits'], ['implements', 'Implements'], ['has', 'Holds a'], ['guess', 'Likely call'],
  ];
  const hidden = (e) => state.hide.has(e.kind) || (e.guess && state.hide.has('guess'));

  // ---- text measuring
  const ctx = document.createElement('canvas').getContext('2d');
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const FONT = { sans: `600 13px ${css('--sans')}`, mono: `12px ${css('--mono')}`, sub: `11px ${css('--sans')}` };
  const width = (s, f) => { ctx.font = FONT[f]; return Math.ceil(ctx.measureText(s).width); };
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const SIGN = { public: '+', private: '−', protected: '#', package: '~', internal: '~' };
  const args = (n) => n.params.map((p) => p.name || p.type).join(', ');
  const rowText = (n) => clip(`${SIGN[n.visibility]} ${n.name}(${clip(args(n), 26)})${n.returns ? ': ' + clip(n.returns, 18) : ''}`, 54);
  const fullSig = (n) => `${n.async ? 'async ' : ''}${n.name}(${n.params.map((p) => p.name + (p.optional ? '?' : '') + (p.type ? (p.name ? ': ' : '') + p.type : '')).join(', ')})${n.returns ? ': ' + n.returns : ''}`;
  const label = (n) => (n.topLevel ? `${base(n.file)} (top level)` : n.owner ? `${nodes.get(n.owner).name}.${n.name}` : n.name);
  const kindClass = (k) => (k === 'interface' || k === 'trait' || k === 'module' ? 'k-interface' : ['enum', 'type', 'record'].includes(k) ? 'k-data' : 'k-class');

  // ---- choose what to show
  function visible() {
    if (state.mode === 'project') {
      const show = new Set();
      for (const [p, f] of files) if (isOpen(p)) for (const n of f.items) show.add(n.id);
      return { show, files: [...files.keys()] };
    }
    if (state.mode === 'file') {
      const own = new Set(files.get(state.file).items.map((n) => n.id));
      const near = new Set();
      for (const id of own) {
        for (const e of outOf.get(id) || []) if (!hidden(e) && !own.has(e.to)) near.add(e.to);
        for (const e of into.get(id) || []) if (!hidden(e) && !own.has(e.from)) near.add(e.from);
      }
      const others = new Set([...near].map((id) => nodes.get(id).file));
      others.delete(state.file);
      const closeOthers = near.size > 40;
      return { show: closeOthers ? own : new Set([...own, ...near]), files: [state.file, ...others], core: own, closed: closeOthers ? others : new Set() };
    }
    const show = new Set([state.fn]);
    const walk = (start, map, end) => {
      let edge = [start];
      for (let d = 0; d < state.depth; d++) {
        const next = [];
        for (const id of edge) for (const e of map.get(id) || []) if (!hidden(e) && e.kind !== 'has' && !show.has(e[end])) { show.add(e[end]); next.push(e[end]); }
        edge = next;
      }
    };
    walk(state.fn, outOf, 'to');
    walk(state.fn, into, 'from');
    return { show, files: [...new Set([...show].map((id) => nodes.get(id).file))], core: show };
  }
  const isOpen = (p) => state.open.has(p) && (!folderOf.size || state.openFolders.has(folderOf.get(p)));

  // ---- turn it into boxes and lines
  const ROW = 20;
  function build() {
    const v = visible();
    const unitOf = (id) => {
      const n = nodes.get(id);
      if (state.mode === 'project') {
        if (folderOf.size && !state.openFolders.has(folderOf.get(n.file))) return 'folder:' + folderOf.get(n.file);
        if (!isOpen(n.file)) return 'file:' + n.file;
      } else if (v.closed?.has(n.file)) return 'file:' + n.file;
      if (!v.show.has(id)) return null;
      return n.owner || id;
    };
    const lines = new Map();
    const inner = new Map(); // calls between methods of one class
    const recursive = new Set();
    for (const e of M.edges) {
      if (hidden(e)) continue;
      if (e.from === e.to) { recursive.add(e.from); continue; }
      if (state.mode === 'file' && !v.core.has(e.from) && !v.core.has(e.to)) continue;
      const a = unitOf(e.from); const b = unitOf(e.to);
      if (!a || !b) continue;
      const closed = /^(file|folder):/;
      if (a === b) { if (!closed.test(a) && nodes.get(e.from).owner && nodes.get(e.to).owner) push(inner, a, e); continue; }
      const kind = closed.test(a) && closed.test(b) ? 'uses' : e.kind;
      const ra = closed.test(a) ? null : e.from; const rb = closed.test(b) ? null : e.to;
      const key = `${ra || a}|${rb || b}|${kind}`;
      const l = lines.get(key);
      if (l) { l.edges.push(e); if (!e.guess) l.guess = false; } else lines.set(key, { a, b, ra, rb, kind, edges: [e], guess: !!e.guess });
    }
    const linked = new Set([...lines.values()].flatMap((l) => [l.a, l.b]));

    const packs = new Map();
    const boxes = new Map();
    const packFor = (p) => { if (!packs.has(p)) packs.set(p, { file: p, boxes: [], loose: [] }); return packs.get(p); };
    const singles = []; // closed files and folders, drawn without a package around them
    if (state.mode === 'project' && folderOf.size) for (const fo of new Set(folderOf.values())) if (!state.openFolders.has(fo)) singles.push(folderBox(fo));
    for (const p of v.files) {
      if (state.mode === 'project' && folderOf.size && !state.openFolders.has(folderOf.get(p))) continue;
      if (state.mode === 'project' ? !isOpen(p) : v.closed?.has(p)) { singles.push(fileBox(p)); continue; }
      const pack = packFor(p);
      const items = files.get(p).items;
      const lone = [];
      const units = new Set();
      for (const n of items) { const u = unitOf(n.id); if (u) units.add(u); }
      for (const u of units) {
        const n = nodes.get(u);
        if (n.type === 'class') {
          const all = members.get(u) || [];
          const box = classBox(n, all.filter((m) => v.show.has(m.id)), all.length, inner.get(u) || [], recursive, v.core?.has(u) || state.mode === 'project');
          (linked.has(u) ? pack.boxes : pack.loose).push(box);
        } else if (linked.has(u) || u === state.fn) pack.boxes.push(fnBox(n, recursive.has(u)));
        else lone.push(n);
      }
      if (lone.length === 1) pack.loose.push(fnBox(lone[0], recursive.has(lone[0].id)));
      else if (lone.length) pack.loose.push(listBox(p, lone));
      if (!items.length) pack.empty = true;
    }
    for (const p of packs.values()) for (const b of [...p.boxes, ...p.loose]) boxes.set(b.id, b);
    for (const b of singles) boxes.set(b.id, b);
    return { packs: [...packs.values()], singles, boxes, lines: [...lines.values()], linked };
  }

  function classBox(n, methods, total, calls, recursive, full) {
    const st = n.kind !== 'class' ? `«${n.kind}»` : n.abstract ? '«abstract»' : '';
    const bases = n.externalBases?.length ? `extends ${clip(n.externalBases.join(', '), 40)}` : '';
    const attrs = full ? n.attributes.slice(0, n.attributes.length > 9 ? 8 : 9) : [];
    const attrRows = attrs.map((a) => ({ text: clip(a.literal ? a.name : `${SIGN[a.visibility]} ${a.name}${a.type ? ': ' + a.type : ''}`, 46), static: a.static }));
    if (full && n.attributes.length > attrs.length) attrRows.push({ text: `… ${n.attributes.length - attrs.length} more`, sub: true });
    const rows = methods.map((m) => ({ id: m.id, node: m, text: rowText(m) + (recursive.has(m.id) ? ' ↻' : '') }));
    const more = total - methods.length;
    // Each call between two methods gets a lane right of the text; short hops sit closest.
    const at = new Map(rows.map((r, i) => [r.id, i]));
    const lanes = [];
    const hops = calls.filter((e) => at.has(e.from) && at.has(e.to)).map((e) => ({ e, a: at.get(e.from), b: at.get(e.to) })).sort((x, y) => Math.abs(x.a - x.b) - Math.abs(y.a - y.b));
    for (const h of hops) {
      const lo = Math.min(h.a, h.b); const hi = Math.max(h.a, h.b);
      let k = lanes.findIndex((l) => l.every(([p, q]) => hi < p || lo > q));
      if (k < 0) { if (lanes.length < 12) { lanes.push([]); k = lanes.length - 1; } else k = 11; }
      lanes[k].push([lo, hi]); h.lane = k;
    }
    const gutter = lanes.length ? 14 + lanes.length * 8 : 0;
    const headH = 30 + (st ? 14 : 0) + (bases ? 14 : 0);
    const textW = Math.max(width(n.name, 'sans') + 28, width(st, 'sub') + 28, width(bases, 'sub') + 28, 110, ...attrRows.map((r) => width(r.text, 'mono') + 24), ...rows.map((r) => width(r.text, 'mono') + 24));
    let y = headH;
    const attrY = y; if (attrRows.length) y += attrRows.length * ROW + 10;
    const rowY = y; if (rows.length || more) y += rows.length * ROW + (more ? ROW : 0) + 10;
    rows.forEach((r, i) => { r.y = rowY + 5 + i * ROW + ROW / 2; });
    return { id: n.id, type: 'class', node: n, st, bases, attrRows, rows, more, hops, textW, headH, attrY, rowY, w: textW + gutter, h: Math.max(y, headH + 6) };
  }
  function fnBox(n, rec) {
    const name = clip(n.topLevel ? n.name : `${n.name}()`, 40) + (rec ? ' ↻' : '');
    const parent = n.parent && nodes.get(n.parent);
    const sub = clip([args(n), n.returns && '→ ' + n.returns].filter(Boolean).join('  '), 44) || (parent ? '' : n.topLevel ? 'runs on load' : '');
    const inn = parent ? `inside ${clip(parent.name, 30)}` : '';
    const subs = [sub, inn].filter(Boolean);
    return { id: n.id, type: 'fn', node: n, name, subs, w: Math.max(90, width(name, 'sans') + 30, ...subs.map((s) => width(s, 'sub') + 30)), h: 30 + subs.length * 15 };
  }
  function listBox(p, list) {
    const cols = Math.ceil(list.length / 14);
    const per = Math.ceil(list.length / cols);
    const rows = list.map((n) => ({ id: n.id, node: n, text: clip(`${n.name}(${clip(args(n), 20)})`, 40) }));
    const cw = Math.max(170, ...rows.map((r) => width(r.text, 'mono') + 26));
    rows.forEach((r, i) => { r.x = Math.floor(i / per) * cw; r.y = 35 + (i % per) * ROW + ROW / 2; });
    return { id: 'list:' + p, type: 'list', rows, cw, w: cw * cols, h: 45 + per * ROW };
  }
  function fileBox(p) {
    const f = files.get(p);
    const classes = f.items.filter((n) => n.type === 'class').length;
    const sub = [plural(f.fnCount, 'function'), classes && plural(classes, 'class', 'classes')].filter(Boolean).join(', ');
    const d = clip(dir(p), 40);
    return { id: 'file:' + p, type: 'file', file: p, name: clip(base(p), 40), subs: [d, sub].filter(Boolean), w: Math.max(150, width(clip(base(p), 40), 'sans') + 50, width(sub, 'sub') + 30, width(d, 'sub') + 30), h: 34 + (d ? 30 : 15) };
  }
  function folderBox(fo) {
    const fs = [...folderOf].filter(([, x]) => x === fo).map(([p]) => files.get(p));
    const sub = `${plural(fs.length, 'file')}, ${plural(fs.reduce((a, f) => a + f.fnCount, 0), 'function')}`;
    return { id: 'folder:' + fo, type: 'folder', folder: fo, name: clip(fo, 44) + '/', subs: [sub], w: Math.max(160, width(clip(fo, 44) + '/', 'sans') + 50, width(sub, 'sub') + 30), h: 49 };
  }

  // ---- layout
  const elk = new ELK();
  const OPT = {
    'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.hierarchyHandling': 'INCLUDE_CHILDREN', 'elk.edgeRouting': 'ORTHOGONAL',
    'elk.layered.spacing.nodeNodeBetweenLayers': '56', 'elk.spacing.nodeNode': '22', 'elk.spacing.edgeNode': '14', 'elk.spacing.edgeEdge': '9', 'elk.layered.spacing.edgeNodeBetweenLayers': '16', 'elk.layered.spacing.edgeEdgeBetweenLayers': '9',
    'elk.layered.mergeEdges': 'true', 'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX', 'elk.json.shapeCoords': 'ROOT', 'elk.json.edgeCoords': 'ROOT', 'elk.padding': '[top=0,left=0,bottom=0,right=0]',
  };
  const PAD = { t: 42, s: 16 };

  /** Rows of items, tallest first. Sets x,y on each and returns the total size. */
  function shelve(items, gap, aspect = 1.7) {
    const area = items.reduce((a, b) => a + (b.w + gap) * (b.h + gap), 0);
    const max = Math.max(...items.map((b) => b.w), Math.sqrt(area * aspect));
    let x = 0; let y = 0; let rowH = 0; let W = 0;
    for (const b of [...items].sort((p, q) => q.h - p.h)) {
      if (x && x + b.w > max) { x = 0; y += rowH + gap; rowH = 0; }
      b.x = x; b.y = y; x += b.w + gap; rowH = Math.max(rowH, b.h); W = Math.max(W, x - gap);
    }
    return { w: W, h: y + rowH };
  }

  async function layout(g) {
    const roots = [];
    const rootOf = new Map();
    for (const p of g.packs) {
      const r = { pack: p, id: 'pack:' + p.file };
      if (p.loose.length) p.shelf = shelve(p.loose, 16, 1.2);
      roots.push(r);
      for (const b of [...p.boxes, ...p.loose]) rootOf.set(b.id, r);
    }
    for (const b of g.singles) { const r = { box: b, id: b.id }; roots.push(r); rootOf.set(b.id, r); }

    // Unconnected groups are arranged separately, then packed side by side.
    const parent = new Map(roots.map((r) => [r, r]));
    const find = (r) => { while (parent.get(r) !== r) { parent.set(r, parent.get(parent.get(r))); r = parent.get(r); } return r; };
    for (const l of g.lines) parent.set(find(rootOf.get(l.a)), find(rootOf.get(l.b)));
    const groups = new Map();
    for (const r of roots) push(groups, find(r), r);

    const ports = new Map();
    const port = (l, side) => {
      const u = side === 'E' ? l.a : l.b; const row = side === 'E' ? l.ra : l.rb;
      const b = g.boxes.get(u);
      if (b.type !== 'class') return u;
      const r = row && row !== u ? b.rows.find((x) => x.id === row) : null;
      const id = `${u}|${r ? r.id : ''}|${side}`;
      if (!ports.has(u)) ports.set(u, new Map());
      ports.get(u).set(id, { id, width: 0, height: 0, x: side === 'E' ? b.w : 0, y: r ? r.y : b.headH / 2, layoutOptions: { 'elk.port.side': side === 'E' ? 'EAST' : 'WEST' } });
      return id;
    };
    g.lines.forEach((l, i) => { l.id = 'l' + i; l.s = port(l, 'E'); l.t = port(l, 'W'); });

    const leaf = (b) => ({ id: b.id, width: b.w, height: b.h, ...(ports.has(b.id) ? { ports: [...ports.get(b.id).values()], layoutOptions: { 'elk.portConstraints': 'FIXED_POS' } } : {}) });
    const comps = await Promise.all([...groups.values()].map(async (rs) => {
      const set = new Set(rs);
      const res = await elk.layout({
        id: 'root', layoutOptions: OPT,
        children: rs.map((r) => (r.box ? leaf(r.box) : {
          id: r.id, layoutOptions: { 'elk.padding': `[top=${PAD.t},left=${PAD.s},bottom=${PAD.s},right=${PAD.s}]`, 'elk.nodeSize.constraints': 'MINIMUM_SIZE', 'elk.nodeSize.minimum': `(${width(r.pack.file, 'sans') + 64},70)` },
          children: [...r.pack.boxes.map(leaf), ...(r.pack.shelf ? [{ id: 'shelf:' + r.pack.file, width: r.pack.shelf.w, height: r.pack.shelf.h }] : []), ...(r.pack.empty ? [{ id: 'none:' + r.pack.file, width: 160, height: 14 }] : [])],
        })),
        edges: g.lines.filter((l) => set.has(rootOf.get(l.a))).map((l) => ({ id: l.id, sources: [l.s], targets: [l.t] })),
      });
      return { res, rs, w: res.width, h: res.height };
    }));
    const size = shelve(comps, 36);
    const byId = new Map(g.lines.map((l) => [l.id, l]));
    for (const c of comps) {
      for (const k of c.res.children) {
        if (g.boxes.has(k.id)) { Object.assign(g.boxes.get(k.id), { X: k.x + c.x, Y: k.y + c.y }); continue; }
        const pack = c.rs.find((r) => r.id === k.id).pack;
        Object.assign(pack, { X: k.x + c.x, Y: k.y + c.y, W: k.width, H: k.height });
        for (const b of k.children) {
          if (b.id.startsWith('shelf:')) for (const s of pack.loose) Object.assign(s, { X: b.x + c.x + s.x, Y: b.y + c.y + s.y });
          else if (g.boxes.has(b.id)) Object.assign(g.boxes.get(b.id), { X: b.x + c.x, Y: b.y + c.y });
        }
      }
      for (const e of c.res.edges || []) byId.get(e.id).points = (e.sections || []).flatMap((s) => [s.startPoint, ...(s.bendPoints || []), s.endPoint]).map((p) => ({ x: p.x + c.x, y: p.y + c.y }));
    }
    return size;
  }

  // ---- drawing
  function el(tag, attrs, ...kids) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    for (const k of kids) if (k != null) e.append(k);
    return e;
  }
  const tx = (x, y, cls, s) => el('text', { x, y, class: cls }, s);

  function smooth(p) {
    let d = `M${p[0].x},${p[0].y}`;
    for (let i = 1; i < p.length - 1; i++) {
      const a = p[i - 1]; const b = p[i]; const c = p[i + 1];
      const l1 = Math.hypot(b.x - a.x, b.y - a.y); const l2 = Math.hypot(c.x - b.x, c.y - b.y);
      const r = Math.min(6, l1 / 2, l2 / 2);
      if (!r) continue;
      d += `L${b.x - ((b.x - a.x) / l1) * r},${b.y - ((b.y - a.y) / l1) * r}Q${b.x},${b.y} ${b.x + ((c.x - b.x) / l2) * r},${b.y + ((c.y - b.y) / l2) * r}`;
    }
    const z = p[p.length - 1];
    return d + `L${z.x},${z.y}`;
  }
  const HEADS = { call: ['call', 'M1,1L8,5L1,9'], uses: ['call', 'M1,1L8,5L1,9'], creates: ['creates', 'M1,1L8,5L1,9'], ref: ['ref', 'M1,1L8,5L1,9'], extends: ['extends', 'M1,1L11,6L1,11Z'], implements: ['extends', 'M1,1L11,6L1,11Z'], has: ['has', 'M1,5L7,1L13,5L7,9Z'] };
  function defs() {
    const d = el('defs');
    for (const k of ['call', 'creates', 'ref', 'extends', 'has']) {
      const big = k === 'extends'; const dia = k === 'has';
      d.append(el('marker', { id: 'h-' + k, markerUnits: 'userSpaceOnUse', markerWidth: 14, markerHeight: 12, refX: big ? 11 : dia ? 1 : 8, refY: big ? 6 : 5, orient: 'auto' }, el('path', { d: HEADS[k][1], class: 'm-' + k, 'stroke-width': 1.4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' })));
    }
    return d;
  }
  const lineAttrs = (kind, guess) => ({ class: `e e-${kind}${guess ? ' guess' : ''}`, [kind === 'has' ? 'marker-start' : 'marker-end']: `url(#h-${HEADS[kind][0]})` });
  const VERB = { call: 'calls', creates: 'creates', ref: 'passes', extends: 'inherits from', implements: 'implements', has: 'holds a' };
  const describe = (l) => l.edges.slice(0, 12).map((e) => `${label(nodes.get(e.from))} ${e.guess ? 'probably ' : ''}${VERB[e.kind]} ${label(nodes.get(e.to))}`).join('\n') + (l.edges.length > 12 ? `\n… ${l.edges.length - 12} more` : '');

  let drawn = null;
  function draw(g) {
    const frag = document.createDocumentFragment();
    frag.append(defs());
    const els = new Map(); // node or unit id -> elements
    const edgeEls = [];
    for (const p of g.packs) {
      const k = el('g', { class: 'pack' + (state.mode === 'file' && p.file === state.file ? ' main' : ''), transform: `translate(${p.X},${p.Y})` },
        el('rect', { class: 'bg', width: p.W, height: p.H, rx: 8 }), tx(PAD.s, 25, null, p.file), p.empty ? tx(PAD.s, PAD.t + 10, 'sub', 'No functions or classes in this file') : null);
      if (state.mode === 'project') k.append(toggle(p.W - 26, 10, '−', 'Close this file', () => { state.open.delete(p.file); render(true); }));
      k.querySelector('text').addEventListener('click', () => select('file:' + p.file));
      k.querySelector('text').addEventListener('dblclick', () => go({ mode: 'file', file: p.file, sel: 'file:' + p.file }));
      frag.append(k);
    }
    for (const l of g.lines) {
      if (!l.points?.length) continue;
      const d = smooth(l.points);
      const w = l.kind === 'uses' ? 1.2 + Math.min(3, Math.log2(l.edges.length) * 0.6) : null;
      const e = el('g', { class: 'edge' }, el('path', { d, class: 'wide' }), el('path', { d, ...lineAttrs(l.kind, l.guess), ...(w ? { style: `stroke-width:${w}` } : {}) }), el('title', {}, describe(l)));
      edgeEls.push({ e, a: [l.a, l.ra], b: [l.b, l.rb], ends: [l.ra || l.a, l.rb || l.b], units: [l.a, l.b] });
      frag.append(e);
    }
    for (const b of g.boxes.values()) {
      const cls = b.type === 'class' ? kindClass(b.node.kind) : b.type === 'fn' ? 'k-fn' : b.type === 'list' ? 'k-list' : 'k-file';
      const k = el('g', { class: `box ${cls}`, transform: `translate(${b.X},${b.Y})` });
      const rx = b.type === 'fn' ? 8 : 5;
      k.append(el('rect', { class: 'frame', width: b.w, height: b.h, rx }));
      if (b.type === 'class') drawClass(k, b, edgeEls, els);
      else if (b.type === 'list') {
        k.append(tx(12, 21, 'sub', 'No links to other code'));
        for (const r of b.rows) k.append(row(r, r.x, b.cw, els));
      } else {
        if (b.type === 'fn') k.append(el('path', { class: 'bar', d: `M8,0H4V${b.h}H8A8,8 0 0 1 0,${b.h - 8}V8A8,8 0 0 1 8,0Z` }));
        k.append(tx(15, 20, 'title' + (b.node?.static ? ' static' : ''), b.name));
        b.subs.forEach((s, i) => k.append(tx(15, 36 + i * 15, 'sub', s)));
        if (b.type !== 'fn' && state.mode === 'project') k.append(toggle(b.w - 26, 8, '+', b.type === 'file' ? 'Show the functions in this file' : 'Show the files in this folder', () => openUnit(b)));
      }
      k.append(el('rect', { class: 'cover', width: b.w, height: b.h, rx, 'pointer-events': 'none' }));
      if (b.type !== 'list') {
        push(els, b.id, k);
        k.addEventListener('click', (ev) => { if (!moved && !ev.target.closest('.fnrow,.toggle')) select(b.id); });
        k.addEventListener('dblclick', (ev) => { if (ev.target.closest('.fnrow,.toggle')) return; if (b.type === 'fn') go({ mode: 'function', fn: b.id, sel: b.id, file: b.node.file }); else if (b.type === 'class') go({ mode: 'file', file: b.node.file, sel: b.id }); else if (b.type === 'file') go({ mode: 'file', file: b.file, sel: b.id }); else openUnit(b); });
        k.addEventListener('mouseenter', () => hover(b.id));
        k.addEventListener('mouseleave', () => hover(null));
      }
      frag.append(k);
    }
    world.replaceChildren(frag);
    drawn = { ...g, els, edgeEls };
  }
  function toggle(x, y, s, title, fn) {
    const t = el('g', { class: 'toggle box', transform: `translate(${x},${y})`, role: 'button', 'aria-label': title }, el('rect', { class: 'frame', width: 18, height: 18, rx: 4 }), el('text', { x: 9, y: 13.5, 'text-anchor': 'middle' }, s), el('title', {}, title));
    t.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    return t;
  }
  function openUnit(b) {
    if (b.type === 'folder') state.openFolders.add(b.folder); else state.open.add(b.file);
    render(true);
  }
  function row(r, x, w, els) {
    const n = r.node;
    const k = el('g', { class: 'fnrow' }, el('rect', { class: 'hit', x: x + 2, y: r.y - ROW / 2, width: w - 4, height: ROW, rx: 3 }), tx(x + 12, r.y + 4, `mono${n.static ? ' static' : ''}${n.abstract ? ' abs' : ''}`, r.text), el('title', {}, fullSig(n) + (n.doc ? '\n' + n.doc : '')));
    push(els, r.id, k);
    k.addEventListener('click', () => { if (!moved) select(r.id); });
    k.addEventListener('dblclick', () => go({ mode: 'function', fn: r.id, sel: r.id, file: n.file }));
    k.addEventListener('mouseenter', () => hover(r.id));
    k.addEventListener('mouseleave', () => hover(null));
    return k;
  }
  function drawClass(k, b, edgeEls, els) {
    k.append(el('path', { class: 'head', d: `M0.5,${b.headH}V5A4.5,4.5 0 0 1 5,0.5H${b.w - 5}A4.5,4.5 0 0 1 ${b.w - 0.5},5V${b.headH}Z` }));
    let y = 19;
    if (b.st) { k.append(tx(12, 16, 'sub', b.st)); y = 32; }
    k.append(tx(12, y, 'title' + (b.node.abstract || b.node.kind === 'interface' ? ' abs' : ''), b.node.name));
    if (b.bases) k.append(tx(12, y + 15, 'sub', b.bases));
    if (b.attrRows.length) {
      k.append(el('line', { x1: 0, x2: b.w, y1: b.attrY, y2: b.attrY }));
      b.attrRows.forEach((r, i) => k.append(tx(12, b.attrY + 5 + i * ROW + 14, r.sub ? 'sub' : 'mono' + (r.static ? ' static' : ''), r.text)));
    }
    if (b.rows.length || b.more) {
      k.append(el('line', { x1: 0, x2: b.w, y1: b.rowY, y2: b.rowY }));
      for (const r of b.rows) k.append(row(r, 0, b.textW, els));
      if (b.more) k.append(tx(12, b.rowY + 5 + b.rows.length * ROW + 14, 'sub', `… ${b.more} more here`));
    }
    for (const h of b.hops) {
      const x0 = b.textW - 6; const x1 = b.textW + 8 + h.lane * 8;
      const off = h.b > h.a ? 3 : -3;
      const p = [{ x: x0, y: b.rows[h.a].y + off }, { x: x1, y: b.rows[h.a].y + off }, { x: x1, y: b.rows[h.b].y - off }, { x: x0 + 2, y: b.rows[h.b].y - off }];
      const e = el('g', { class: 'edge' }, el('path', { d: smooth(p), class: 'wide' }), el('path', { d: smooth(p), ...lineAttrs(h.e.kind, h.e.guess) }), el('title', {}, describe({ edges: [h.e] })));
      edgeEls.push({ e, ends: [h.e.from, h.e.to], units: [b.id, b.id], inner: true });
      k.append(e);
    }
  }

  // ---- highlight
  let hot = [];
  function hover(id) { highlight(id || state.sel); }
  function highlight(id) {
    for (const e of hot) e.classList.remove('hot');
    hot = [];
    world.classList.remove('focus');
    if (!id || !drawn || !drawn.els.has(id)) return;
    const n = nodes.get(id);
    const whole = !n || n.type === 'class'; // a class lights up with everything its methods touch
    const mark = (x) => { for (const e of drawn.els.get(x) || []) { e.classList.add('hot'); hot.push(e); const b = e.closest('.box'); if (b && b !== e) { b.classList.add('hot'); hot.push(b); } } };
    const near = drawn.edgeEls.filter((l) => (whole ? l.units : l.ends).includes(id));
    if (!near.length) return;
    mark(id);
    for (const l of near) { l.e.classList.add('hot'); hot.push(l.e); if (!l.inner || !whole) l.ends.forEach(mark); l.units.forEach((u) => { const b = drawn.els.get(u); if (b) { b.forEach((x) => { x.classList.add('hot'); hot.push(x); }); } }); }
    world.classList.add('focus');
  }
  function paintSel() {
    for (const e of world.querySelectorAll('.sel')) e.classList.remove('sel');
    for (const e of drawn?.els.get(state.sel) || []) e.classList.add('sel');
    highlight(state.sel);
  }

  // ---- selection and navigation
  function select(id, center) {
    state.sel = id;
    keepView();
    header(); paintSel(); info(); tree();
    if (center) centerOn(id);
  }
  function go(change) { Object.assign(state, change); render(); }
  /** Bring something on screen, changing view only when it is not in this one. */
  function reveal(id) {
    if (drawn?.els.has(id)) return select(id, true);
    const n = nodes.get(id);
    if (!n) return go({ mode: 'file', file: id.slice(5), sel: id });
    if (state.mode === 'function' && n.type === 'function') go({ fn: id, sel: id, file: n.file });
    else go({ mode: 'file', file: n.file, sel: id });
  }
  let ticket = 0;
  async function render(keep) {
    const mine = ++ticket;
    keepView();
    header(); legend(); tree(); info();
    $('busy').hidden = false;
    $('note').hidden = true;
    await new Promise((r) => setTimeout(r, 20));
    try {
      const g = build();
      const size = await layout(g);
      if (mine !== ticket) return;
      draw(g);
      extent = size;
      if (!keep) fit();
      paintSel();
      if (!keep && state.sel && state.mode === 'file' && nodes.has(state.sel) && view.k < 0.5) centerOn(state.sel);
      note();
    } catch (e) {
      if (mine !== ticket) return;
      $('note').textContent = `The diagram could not be arranged: ${e.message}`; $('note').hidden = false;
      console.error(e);
    } finally { if (mine === ticket) $('busy').hidden = true; }
  }
  function note() {
    const parts = [];
    if (M.omitted) parts.push(`${M.omitted} files were left out because the project is over the file limit.`);
    const f = state.mode !== 'project' && files.get(state.file);
    if (f?.hasError) parts.push('Part of this file did not parse, so some functions may be missing.');
    if (state.mode === 'file' && f.fnCount > 120) parts.push(`This file has ${f.fnCount} functions. Pick one from the list, then press Function for a readable view.`);
    if (state.mode === 'function' && drawn.boxes.size === 1 && !drawn.lines.length && !drawn.packs[0]?.boxes[0]?.hops?.length) parts.push('Nothing else in the project is linked to this function.');
    $('note').textContent = parts.join(' '); $('note').hidden = !parts.length;
  }

  // ---- pan and zoom
  const view = { x: 0, y: 0, k: 1 };
  let extent = { w: 1, h: 1 };
  let moved = false;
  const apply = () => world.setAttribute('transform', `translate(${view.x},${view.y}) scale(${view.k})`);
  function fit() {
    const r = canvas.getBoundingClientRect();
    view.k = Math.max(0.05, Math.min(1.15, (r.width - 50) / extent.w, (r.height - 100) / extent.h));
    view.x = (r.width - extent.w * view.k) / 2; view.y = Math.max(24, (r.height - 50 - extent.h * view.k) / 2);
    apply();
  }
  function zoom(f, cx, cy) {
    const r = canvas.getBoundingClientRect();
    cx ??= r.width / 2; cy ??= r.height / 2;
    const k = Math.max(0.05, Math.min(3, view.k * f));
    view.x = cx - ((cx - view.x) * k) / view.k; view.y = cy - ((cy - view.y) * k) / view.k; view.k = k;
    apply();
  }
  function centerOn(id) {
    const e = drawn?.els.get(id)?.[0];
    if (!e) return;
    const r = canvas.getBoundingClientRect();
    if (view.k < 0.6) zoom(0.9 / view.k);
    const b = e.getBoundingClientRect();
    view.x += r.left + r.width / 2 - (b.left + b.width / 2); view.y += r.top + r.height / 2 - (b.top + b.height / 2);
    apply();
  }
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); const r = canvas.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 1) return;
    const s = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    moved = false;
    const move = (m) => { if (!moved && Math.hypot(m.clientX - s.x, m.clientY - s.y) < 4) return; moved = true; canvas.classList.add('drag'); view.x = s.vx + m.clientX - s.x; view.y = s.vy + m.clientY - s.y; apply(); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); canvas.classList.remove('drag'); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  });
  canvas.addEventListener('click', (e) => { if (!moved && e.target === canvas) select(null); });

  // ---- header, legend
  function header() {
    for (const b of document.querySelectorAll('[data-mode]')) {
      b.setAttribute('aria-selected', b.dataset.mode === state.mode);
      b.disabled = (b.dataset.mode === 'function' && !(state.fn || nodes.get(state.sel)?.type === 'function')) || (b.dataset.mode === 'file' && !state.file && !fileOf(state.sel));
      b.title = b.disabled ? `Select a ${b.dataset.mode} first` : '';
    }
    const w = $('where');
    if (state.mode === 'project') w.innerHTML = `${esc(M.name)} <span>${plural(files.size, 'file')}, ${plural(fnTotal, 'function')}</span>`;
    else if (state.mode === 'file') w.innerHTML = esc(state.file);
    else w.innerHTML = `${esc(label(nodes.get(state.fn)))} <span>${esc(state.file)}</span>`;
    const x = $('expand');
    if (state.mode === 'project') {
      const any = state.open.size || state.openFolders.size;
      x.hidden = false;
      x.textContent = any ? 'Close all files' : 'Open all files';
      x.disabled = !any && fnTotal > 700;
      x.title = x.disabled ? 'Too many functions to draw at once. Open files one at a time.' : '';
    } else if (state.mode === 'function') { x.hidden = false; x.disabled = false; x.title = 'How many calls away to look'; x.textContent = `Steps away: ${state.depth}`; } else x.hidden = true;
  }
  const fileOf = (id) => (id?.startsWith('file:') ? id.slice(5) : nodes.get(id)?.file);
  for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => {
    const m = b.dataset.mode; const n = nodes.get(state.sel);
    if (m === 'file') go({ mode: m, file: fileOf(state.sel) || state.file });
    else if (m === 'function') { const id = n?.type === 'function' ? n.id : state.fn; go({ mode: m, fn: id, sel: id, file: nodes.get(id).file }); } else go({ mode: m });
  });
  $('expand').addEventListener('click', () => {
    if (state.mode === 'function') { state.depth = (state.depth % 4) + 1; return render(); }
    if (state.open.size || state.openFolders.size) { state.open.clear(); state.openFolders.clear(); } else { state.open = new Set(files.keys()); state.openFolders = new Set(folderOf.values()); }
    render();
  });
  $('in').onclick = () => zoom(1.25); $('out').onclick = () => zoom(0.8); $('fit').onclick = fit;
  function legend() {
    const have = new Set(M.edges.map((e) => e.kind)); if (M.edges.some((e) => e.guess)) have.add('guess');
    $('legend').replaceChildren(...REL.filter(([k]) => have.has(k)).map(([k, name]) => {
      const b = document.createElement('button');
      const kind = k === 'guess' ? 'call' : k;
      const s = el('svg', { width: 34, height: 12 }, el('path', { d: 'M2,6H31', ...lineAttrs(kind, k === 'guess') }));
      b.append(s, name);
      b.setAttribute('aria-pressed', !state.hide.has(k));
      b.title = (state.hide.has(k) ? 'Show' : 'Hide') + (k === 'guess' ? ' calls matched only by a unique method name' : ` "${name}" lines`);
      b.onclick = () => { if (!state.hide.delete(k)) state.hide.add(k); render(); };
      return b;
    }));
    $('legend').hidden = !have.size;
  }

  // ---- side list
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function item(cls, name, tag, count, on, fn, title) {
    const b = document.createElement(fn ? 'button' : 'div');
    b.className = 'row ' + cls + (on ? ' on' : '');
    b.innerHTML = `<span class="nm">${esc(name)}</span>${tag ? `<span class="tag">${esc(tag)}</span>` : ''}${count != null ? `<span class="ct">${count}</span>` : ''}`;
    if (fn) b.onclick = fn;
    b.title = title || name;
    return b;
  }
  function tree() {
    const q = $('search').value.trim().toLowerCase();
    const out = [];
    document.body.classList.toggle('searching', !!q);
    if (q) {
      const score = (n) => { const s = n.name.toLowerCase(); return s === q ? 0 : s.startsWith(q) ? 1 : s.includes(q) ? 2 : label(n).toLowerCase().includes(q) || n.file.toLowerCase().includes(q) ? 3 : 9; };
      const hits = M.nodes.map((n) => [score(n), n]).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name));
      for (const [, n] of hits.slice(0, 150)) out.push(item('fnm', n.type === 'class' ? n.name : label(n) + (n.topLevel ? '' : '()'), base(n.file), null, state.sel === n.id, () => reveal(n.id), n.file));
      if (!hits.length) out.push(item('dir', `Nothing named "${q}"`));
    } else {
      let last = null;
      const openFile = fileOf(state.sel) || state.file;
      for (const [p, f] of files) {
        if (dir(p) !== last) { last = dir(p); if (last) out.push(item('dir', last + '/')); }
        out.push(item('file', base(p), null, f.fnCount, state.sel === 'file:' + p, () => (state.mode === 'project' ? reveal('file:' + p) : go({ mode: 'file', file: p, sel: null })), p));
        if (p !== openFile) continue;
        for (const n of f.items) {
          if (n.owner) continue;
          out.push(item('fnm d1', n.type === 'class' ? n.name : n.name + (n.topLevel ? '' : '()'), n.type === 'class' ? n.kind : '', null, state.sel === n.id, () => reveal(n.id)));
          for (const m of members.get(n.id) || []) out.push(item('fnm d2', m.name + '()', '', null, state.sel === m.id, () => reveal(m.id)));
        }
      }
    }
    const t = $('tree'); const top = t.scrollTop;
    t.replaceChildren(...out); t.scrollTop = top;
  }
  $('search').addEventListener('input', tree);

  // ---- details
  const openCode = (file, line) => {
    if (vscode) return `<button class="btn" data-open="${esc(file)}" data-line="${line}">Open code</button>`;
    return `<a class="btn" href="vscode://file/${esc(encodeURI(M.root + '/' + file))}:${line}">Open in VS Code</a>`;
  };
  function list(title, ids, hint) {
    const u = [...new Map(ids.map((x) => [x.id, x])).values()];
    if (!u.length) return hint ? `<h3>${title}</h3><p class="muted">${hint}</p>` : '';
    return `<h3>${title} <span>${u.length}</span></h3>` + u.map(({ id, tag }) => { const n = nodes.get(id); return `<button class="row" data-go="${esc(id)}" title="${esc(n ? n.file + ':' + n.line : id)}"><span class="nm fnm">${esc(n ? label(n) + (n.type === 'function' && !n.topLevel ? '()' : '') : id.slice(5))}</span><span class="ct">${esc(tag ?? (n ? base(n.file) : ''))}</span></button>`; }).join('');
  }
  const pickE = (map, id, kinds, end) => (map.get(id) || []).filter((e) => kinds.includes(e.kind)).map((e) => ({ id: e[end], tag: e.guess ? 'likely' : undefined }));
  function info() {
    const id = state.sel; const n = nodes.get(id);
    let h = '';
    if (n?.type === 'function') {
      h = `<h2>${esc(label(n))}</h2><p class="muted">${esc(n.file)}:${n.line}</p>${n.doc ? `<p>${esc(n.doc)}</p>` : ''}${n.topLevel ? '' : `<div class="sig">${esc(fullSig(n))}</div>`}
        <div class="acts">${openCode(n.file, n.line)}${state.mode === 'function' && state.fn === id ? '' : `<button class="btn" data-focus="${esc(id)}">Show only its links</button>`}</div>`;
      h += list('Calls', pickE(outOf, id, ['call'], 'to'), 'No functions in this project.') + list('Called by', pickE(into, id, ['call'], 'from'), 'No calls found in this project.');
      h += list('Creates', pickE(outOf, id, ['creates'], 'to')) + list('Created by', pickE(into, id, ['creates'], 'from')) + list('Passes as callback', pickE(outOf, id, ['ref'], 'to')) + list('Passed as callback by', pickE(into, id, ['ref'], 'from'));
      h += list(nodes.get(n.overrides)?.abstract ? 'Implements' : 'Overrides', n.overrides ? [{ id: n.overrides }] : []) + list(n.abstract ? 'Implemented by' : 'Overridden by', (overriddenBy.get(id) || []).map((x) => ({ id: x.id })));
      if (n.external.length) h += `<h3>Outside calls <span>${n.external.length}</span></h3><p class="muted fnm">${esc(n.external.join(', '))}</p>`;
    } else if (n) {
      const ms = members.get(id) || [];
      h = `<h2>${esc(n.name)}</h2><p class="muted">${n.abstract ? 'abstract ' : ''}${n.kind} in ${esc(n.file)}:${n.line}</p>${n.doc ? `<p>${esc(n.doc)}</p>` : ''}<div class="acts">${openCode(n.file, n.line)}</div>`;
      h += list('Inherits from', pickE(outOf, id, ['extends', 'implements'], 'to')) + list('Inherited by', pickE(into, id, ['extends', 'implements'], 'from'));
      h += list('Holds', pickE(outOf, id, ['has'], 'to')) + list('Held by', pickE(into, id, ['has'], 'from'));
      h += list('Created by', [id, ...ms.map((m) => m.id)].flatMap((x) => pickE(into, x, ['creates'], 'from')));
      h += list('Methods', ms.map((m) => ({ id: m.id, tag: '' })));
    } else if (id?.startsWith('file:')) {
      const p = id.slice(5); const f = files.get(p);
      const tally = (map, end) => { const c = new Map(); for (const x of f.items) for (const e of map.get(x.id) || []) { const o = nodes.get(e[end]).file; if (o !== p) c.set(o, (c.get(o) || 0) + 1); } return [...c].sort((a, b) => b[1] - a[1]).map(([o, k]) => ({ id: 'file:' + o, tag: plural(k, 'link') })); };
      h = `<h2>${esc(base(p))}</h2><p class="muted">${esc(p)}<br>${esc(f.language)}, ${plural(f.lines, 'line')}</p><div class="acts">${openCode(p, 1)}${state.mode === 'file' && state.file === p ? '' : `<button class="btn" data-file="${esc(p)}">Show this file</button>`}</div>`;
      h += list('Uses', tally(outOf, 'to')) + list('Used by', tally(into, 'from')) + list('Contains', f.items.filter((x) => !x.owner).map((x) => ({ id: x.id, tag: x.type === 'class' ? x.kind : '' })));
    } else {
      const pool = state.mode === 'project' ? M.nodes : files.get(state.file).items;
      const fns = pool.filter((x) => x.type === 'function');
      const cnt = (m, x) => new Set((m.get(x.id) || []).filter((e) => e.from !== e.to && ['call', 'ref', 'creates'].includes(e.kind)).map((e) => e.from + e.to)).size;
      const used = fns.map((x) => ({ id: x.id, k: cnt(into, x) })).filter((x) => x.k > 1).sort((a, b) => b.k - a.k).slice(0, 8).map((x) => ({ id: x.id, tag: `used by ${x.k}` }));
      const start = fns.filter((x) => !cnt(into, x) && !x.overrides).map((x) => ({ id: x.id, k: cnt(outOf, x) })).filter((x) => x.k).sort((a, b) => b.k - a.k).slice(0, 8).map((x) => ({ id: x.id, tag: `uses ${x.k}` }));
      h = `<h2>${esc(state.mode === 'project' ? M.name : base(state.file))}</h2><p class="muted">Click anything to see what it uses and what uses it. Double-click to go into it. Lines run from the caller to what it calls.</p>`;
      h += list('Starting points', start) + list('Most used', used);
    }
    $('info').innerHTML = h;
    $('info').scrollTop = 0;
  }
  $('info').addEventListener('click', (e) => {
    const t = e.target.closest('[data-go],[data-focus],[data-open],[data-file]');
    if (!t) return;
    const d = t.dataset;
    if (d.go) reveal(d.go);
    else if (d.focus) go({ mode: 'function', fn: d.focus, sel: d.focus, file: nodes.get(d.focus).file });
    else if (d.file) go({ mode: 'file', file: d.file });
    else vscode.postMessage({ type: 'open', file: d.open, line: +d.line });
  });

  // ---- save as image
  function svgText() {
    const vars = [...new Set(document.querySelector('style').textContent.match(/--[\w-]+/g))];
    const raw = document.querySelector('style').textContent.split('/*svg*/')[1].split('/*end*/')[0];
    const val = Object.fromEntries(vars.map((x) => [x, css(x)]));
    const style = raw.replace(/var\((--[\w-]+)\)/g, (_, x) => val[x]);
    const g = world.cloneNode(true);
    g.removeAttribute('transform'); g.removeAttribute('class');
    g.querySelectorAll('.wide,.toggle').forEach((x) => x.remove());
    g.querySelectorAll('.hot,.sel').forEach((x) => x.classList.remove('hot', 'sel'));
    const w = Math.ceil(extent.w + 40); const h = Math.ceil(extent.h + 40);
    const s = el('svg', { xmlns: NS, viewBox: `-20 -20 ${w} ${h}`, width: w, height: h }, el('style', {}, style), el('rect', { x: -20, y: -20, width: w, height: h, fill: val['--bg'] }), g);
    return { text: new XMLSerializer().serializeToString(s), w, h };
  }
  const fileName = (ext) => `${(state.mode === 'project' ? M.name : state.mode === 'file' ? base(state.file) : label(nodes.get(state.fn))).replace(/[^\w.-]+/g, '-')}-uml.${ext}`;
  function save(name, blob) {
    const r = new FileReader();
    r.onload = () => { if (vscode) return vscode.postMessage({ type: 'save', name, data: r.result.split(',')[1] }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
    r.readAsDataURL(blob);
  }
  $('svg').onclick = () => save(fileName('svg'), new Blob([svgText().text], { type: 'image/svg+xml' }));
  $('png').onclick = () => {
    const { text, w, h } = svgText();
    const k = Math.min(2, 16000 / w, 16000 / h, Math.sqrt(1.6e8 / (w * h)));
    const img = new Image();
    img.onload = () => { const c = document.createElement('canvas'); c.width = w * k; c.height = h * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); c.toBlob((b) => { if (b) save(fileName('png'), b); else { $('note').textContent = 'This diagram is too large for a PNG. Save it as SVG.'; $('note').hidden = false; } }); };
    img.onerror = () => { $('note').textContent = 'The PNG could not be made. Save it as SVG.'; $('note').hidden = false; };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
  };

  // ---- theme and keys
  const root = document.documentElement;
  const dark = () => (vscode ? /vscode-(dark|high-contrast)(?!-light)/.test(document.body.className) : matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dark', dark());
  if (vscode) new MutationObserver(() => root.classList.toggle('dark', dark())).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  $('theme').hidden = !!vscode;
  $('theme').onclick = () => root.classList.toggle('dark');
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input')) { if (e.key === 'Escape') { e.target.value = ''; tree(); e.target.blur(); } if (e.key === 'Enter') $('tree').querySelector('button')?.click(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '/') { e.preventDefault(); $('search').focus(); } else if (e.key === 'f') fit(); else if (e.key === '+' || e.key === '=') zoom(1.25); else if (e.key === '-') zoom(0.8); else if (e.key === 'Escape') select(null);
  });
  let rs; let seen = '';
  new ResizeObserver(([r]) => { const s = `${Math.round(r.contentRect.width)}x${Math.round(r.contentRect.height)}`; if (s === seen) return; seen = s; clearTimeout(rs); rs = setTimeout(() => drawn && fit(), 120); }).observe(canvas);
  render();
})();
