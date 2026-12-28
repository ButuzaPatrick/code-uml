'use strict';
// Joins the per-file facts into one graph: who calls, creates, extends and holds what.
const path = require('path').posix;
const { LANGUAGES } = require('./languages');
const { baseType } = require('./extract');

// Languages where a bare name can reach another file without a precise import.
const OPEN = new Set(['java', 'c_sharp', 'c', 'go', 'rust', 'php', 'ruby', 'kotlin', 'swift']);
// Languages where `step()` inside a method can mean `this.step()`.
const IMPLICIT_THIS = new Set(['java', 'c_sharp', 'cpp', 'kotlin', 'swift', 'ruby']);
// Method names too common in standard libraries to guess from the name alone.
const COMMON = new Set(('get set add push pop map filter reduce find forEach each some every includes has delete remove clear keys values items entries join split slice splice concat sort reverse ' +
  'length size count then catch finally toString valueOf equals hashCode compareTo append extend insert index update copy format replace trim strip lower upper startswith endswith match test exec search read write open close flush ' +
  'send emit on off once call apply bind next done start stop run init print println log error warn info debug send json text status put post patch end first last min max sum abs round create save load reset isEmpty contains ' +
  'unwrap expect clone iter collect into from as_str to_string ok err is_some is_none lock len cap new build execute query fetch submit show hide focus blur click select dispatch commit rollback main').split(' '));

const push = (map, k, v) => { const a = map.get(k); if (a) a.push(v); else map.set(k, [v]); };

function link(files, meta = {}) {
  const classes = [];
  const functions = [];
  const byPath = new Map();
  const classIndex = new Map();
  const fnIndex = new Map();
  const methodIndex = new Map();
  const ids = new Set();
  const uid = (base) => { let id = base; for (let i = 2; ids.has(id); i++) id = `${base}~${i}`; ids.add(id); return id; };

  // ---- index every definition
  for (const file of files) {
    file.family = LANGUAGES[file.lang].family;
    file.dir = path.dirname(file.path);
    file.topFns = new Map();
    file.topClasses = new Map();
    byPath.set(file.path, file);
    for (const c of file.classes) {
      Object.assign(c, { file, methods: new Map(), parents: [], id: uid(`${file.path}#${c.outer ? c.outer + '.' : ''}${c.name}`) });
      if (!file.topClasses.has(c.name)) file.topClasses.set(c.name, c);
      push(classIndex, `${file.family}:${c.name}`, c);
      classes.push(c);
    }
    file.top.file = file;
  }
  const near = (list, file) => {
    if (!list || !list.length) return null;
    const same = list.filter((x) => x.file === file);
    if (same.length) return same[0];
    if (list.length === 1) return list[0];
    const dir = list.filter((x) => x.file.dir === file.dir);
    if (dir.length === 1) return dir[0];
    const words = file.imports.map((i) => i.source.replace(/::|[.\\]/g, '/').toLowerCase());
    const hinted = list.filter((x) => { const stem = x.file.path.replace(/\.\w+$/, '').toLowerCase(); return words.some((w) => w && (stem.endsWith(w) || w.split('/').slice(0, -1).join('/').endsWith(stem.split('/').pop()) || x.file.dir.toLowerCase().endsWith(w))); });
    return hinted.length === 1 ? hinted[0] : null;
  };

  // Pre-class JavaScript: `function Dog() {}` plus `Dog.prototype.bark = …` is a class with a constructor.
  for (const file of files) if (file.family === 'js') {
    const owners = new Set(file.functions.filter((fn) => fn.ownerRef && fn.owner).map((fn) => fn.owner));
    for (const fn of file.functions) if (!fn.owner && !fn.parentFn && owners.has(fn.name)) Object.assign(fn, { owner: fn.name, ownerRef: true, kind: 'method', isConstructor: true });
  }
  const pathIndex = new Map(); // `app.util.format = function` by its full dotted name

  for (const file of files) {
    const local = new Map();
    for (const c of file.classes) if (!local.has(c.name)) local.set(c.name, c);
    for (const fn of file.functions) {
      fn.file = file;
      if (fn.owner) {
        let owner = null;
        // The innermost class whose body holds the method, else a class of that name nearby.
        for (const c of file.classes) if (c.name === fn.owner && !fn.ownerRef && !fn.outOfLine && c.line <= fn.line && c.endLine >= fn.endLine && (!owner || c.line >= owner.line)) owner = c;
        owner ||= local.get(fn.owner) || near(classIndex.get(`${file.family}:${fn.owner}`), file);
        if (!owner && fn.ownerRef) {
          owner = { name: fn.owner, kind: file.family === 'js' ? 'class' : 'extension', bases: [], attributes: [], line: fn.line, endLine: fn.endLine, doc: '', file, methods: new Map(), parents: [], id: uid(`${file.path}#${fn.owner}`) };
          file.classes.push(owner); classes.push(owner); local.set(fn.owner, owner); push(classIndex, `${file.family}:${fn.owner}`, owner);
        }
        if (!owner) { fn.owner = null; fn.kind = 'function'; fn.static = false; } // `ns::helper` in C++
        fn.ownerCls = owner;
      }
    }
  }

  // ---- C++: a declaration in the class and its out-of-line body are one method
  for (const file of files) {
    file.functions = file.functions.filter((fn) => {
      if (!fn.declaration || !fn.ownerCls) return true;
      const def = files.flatMap((x) => (x.family === 'c' ? x.functions : [])).find((d) => d.outOfLine && d.ownerCls === fn.ownerCls && d.name === fn.name && d.params.length === fn.params.length && !d.merged);
      if (!def) return true;
      Object.assign(def, { merged: true, visibility: fn.visibility, static: fn.static, abstract: false, doc: def.doc || fn.doc });
      return false;
    });
  }

  for (const file of files) for (const fn of file.functions) {
    fn.id = uid(`${file.path}#${fn.ownerCls ? fn.ownerCls.name + '.' : fn.parentFn ? fn.parentFn.name + '.' : ''}${fn.name}`);
    functions.push(fn);
    if (fn.path) push(pathIndex, fn.path, fn);
    if (fn.ownerCls) { push(fn.ownerCls.methods, fn.name, fn); push(methodIndex, `${file.family}:${fn.name}`, fn); } else {
      if (fn.parentFn) push((fn.parentFn.inner ||= new Map()), fn.name, fn);
      else { if (!file.topFns.has(fn.name)) file.topFns.set(fn.name, []); file.topFns.get(fn.name).push(fn); push(fnIndex, `${file.family}:${fn.name}`, fn); }
    }
  }

  // ---- imports
  const stems = new Map();
  for (const file of files) {
    const stem = file.path.replace(/\.\w+$/, '');
    push(stems, stem.split('/').pop(), { stem, file });
    if (/(^|\/)(index|__init__|mod)$/.test(stem)) { const d = path.dirname(stem); push(stems, d.split('/').pop(), { stem: d, file }); }
  }
  const bySuffix = (s, file) => {
    s = s.replace(/^[./@~]+\//, '').replace(/^\/+/, '');
    if (!s || s === '.') return null;
    const hits = (stems.get(s.split('/').pop()) || []).filter((x) => x.file.family === file.family && (x.stem === s || x.stem.endsWith('/' + s)));
    if (hits.length < 2) return hits[0]?.file || null;
    return hits.sort((a, b) => a.stem.length - b.stem.length)[0].file;
  };
  const resolveFile = (source, file) => {
    const key = source; const cache = (file.resolved ||= new Map());
    if (cache.has(key)) return cache.get(key);
    let hit = null;
    if (file.family === 'js') {
      const clean = source.replace(/\.(m|c)?(j|t)sx?$/, '');
      if (/^\.{1,2}(\/|$)/.test(source)) {
        const base = path.join(file.dir, source);
        const base2 = path.join(file.dir, clean);
        hit = byPath.get(base) || null;
        for (const b of [base, base2]) for (const e of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.vue', '.svelte', '/index.ts', '/index.tsx', '/index.js', '/index.jsx']) hit ||= byPath.get(path.join(b + e)) || null;
      } else if (/^(@\/|~\/|#|\/|src\/)/.test(source) || source.includes('/')) hit = bySuffix(clean, file); // path aliases
    } else if (file.family === 'python') {
      const m = /^(\.*)(.*)$/.exec(source);
      const rest = m[2].replace(/\./g, '/');
      if (m[1]) {
        const base = path.join(file.dir, ...Array(m[1].length - 1).fill('..'), rest);
        hit = byPath.get(base + '.py') || byPath.get(path.join(base, '__init__.py')) || null;
      } else hit = byPath.get(path.join(file.dir, rest + '.py')) || bySuffix(rest, file);
    }
    cache.set(key, hit);
    return hit;
  };

  /** A name exported by a file: {fn} | {cls} | {file}. */
  const exported = (file, name, seen = new Set()) => {
    if (!file || seen.has(file)) return null;
    seen.add(file);
    if (name === '*') return { file };
    if (name === 'default') {
      if (file.defaultExport) return inFile(file, file.defaultExport) || imported(file, file.defaultExport, seen);
      if (/\.(vue|svelte)$/.test(file.path)) return { file };
      const star = file.reexports.find((r) => r.local === 'default');
      if (star) return exported(resolveFile(star.source, file), star.name, seen);
      return { file };
    }
    const real = file.exportAlias[name] || name;
    const hit = inFile(file, real) || imported(file, real, seen);
    if (hit) return hit;
    for (const r of file.reexports) if (r.local === name || r.local === '*') { const x = exported(resolveFile(r.source, file), r.local === '*' ? name : r.name, seen); if (x) return x; }
    if (file.family === 'python' && /__init__\.py$/.test(file.path)) { const sub = byPath.get(path.join(file.dir, name + '.py')) || byPath.get(path.join(file.dir, name, '__init__.py')); if (sub) return { file: sub }; }
    return null;
  };
  const inFile = (file, name) => { if (file.topFns.has(name)) return { fn: file.topFns.get(name)[0], fns: file.topFns.get(name) }; if (file.topClasses.has(name)) return { cls: file.topClasses.get(name) }; return null; };
  const imported = (file, name, seen) => {
    for (const im of file.imports) {
      if (im.star && !OPEN.has(file.family)) { const x = exported(resolveFile(im.source, file), name, new Set(seen)); if (x) return x; }
      if (im.local !== name) continue;
      if (OPEN.has(file.family)) return null; // handled by the wider search
      const target = resolveFile(im.source, file);
      if (target) {
        if (im.cjs && im.name === '*') return target.defaultExport ? exported(target, 'default', new Set(seen)) : { file: target };
        const x = exported(target, im.name, new Set(seen));
        if (x) return x;
      }
      if (file.family === 'python' && im.name !== '*') { const sub = resolveFile(im.source.replace(/\.?$/, (d) => d || '.') + im.name, file); if (sub) return { file: sub }; }
      return { external: true };
    }
    return null;
  };

  const goPackage = (file, name) => {
    const im = file.imports.find((i) => i.local === name);
    if (!im) return null;
    const dirs = files.filter((x) => x.family === 'go' && x.dir !== '.' && (im.source === x.dir || im.source.endsWith('/' + x.dir) || x.dir.endsWith('/' + im.source)));
    return dirs.length ? { pkg: dirs } : { external: true };
  };

  /** What a bare name means in this file. */
  const lookup = (file, name) => {
    const own = inFile(file, name) || imported(file, name);
    if (own) return own;
    if (file.family === 'go') {
      const p = goPackage(file, name);
      if (p) return p;
      for (const x of files) if (x.family === 'go' && x.dir === file.dir) { const h = inFile(x, name); if (h) return h; }
      return null;
    }
    if (OPEN.has(file.family) || (file.family === 'js' && !file.isModule && !file.imports.length)) {
      const cls = near(classIndex.get(`${file.family}:${name}`), file);
      if (cls) return { cls };
      const alias = file.imports.find((i) => i.local === name && i.name !== name);
      if (alias) { const c = near(classIndex.get(`${file.family}:${alias.name}`), file) || null; if (c) return { cls: c }; const a = near(fnIndex.get(`${file.family}:${alias.name}`), file); if (a) return { fn: a }; }
      const fns = (fnIndex.get(`${file.family}:${name}`) || []).filter((x) => file.family !== 'c' || x.visibility !== 'private');
      const fn = near(fns, file);
      if (fn) return { fn, fns: fns.filter((x) => x.file === fn.file) };
    }
    return null;
  };
  const classNamed = (file, name) => (name ? lookup(file, name)?.cls || null : null);
  const typeIn = (file, text) => classNamed(file, baseType(text));

  // ---- inheritance
  const edges = new Map();
  const addEdge = (from, to, kind, line, extra) => {
    if (!from || !to) return;
    const key = `${from}|${to}|${kind}`;
    const e = edges.get(key);
    if (e) { if (line && !e.lines.includes(line)) e.lines.push(line); if (!extra?.guess) delete e.guess; return; }
    edges.set(key, { from, to, kind, lines: line ? [line] : [], ...extra });
  };
  for (const file of files) for (const im of file.implements) { const c = file.topClasses.get(im.cls) || near(classIndex.get(`${file.family}:${im.cls}`), file) || file.classes.find((x) => x.name === im.cls); if (c) c.bases.push({ name: im.base, text: im.text, from: file }); }
  for (const c of classes) {
    c.externalBases = [];
    for (const b of c.bases) {
      const p = classNamed(b.from || c.file, b.name);
      if (!p || p === c) { if (!p && b.name && !c.externalBases.includes(b.text)) c.externalBases.push(b.text); continue; }
      if (c.parents.includes(p)) continue;
      c.parents.push(p);
      addEdge(c.id, p.id, p.kind === 'interface' && c.kind !== 'interface' ? 'implements' : 'extends');
    }
  }
  // Go structs satisfy interfaces without saying so.
  const goIfaces = classes.filter((c) => c.file.family === 'go' && c.kind === 'interface' && c.methods.size);
  for (const c of classes) if (c.file.family === 'go' && c.kind !== 'interface' && c.methods.size) for (const i of goIfaces) if (!c.parents.includes(i) && [...i.methods.keys()].every((m) => findMethods(c, m).length)) { c.satisfies = [...(c.satisfies || []), i]; addEdge(c.id, i.id, 'implements'); }

  function findMethods(cls, name, seen = new Set()) {
    if (!cls || seen.has(cls)) return [];
    seen.add(cls);
    if (cls.methods.has(name)) return cls.methods.get(name);
    for (const p of cls.parents) { const m = findMethods(p, name, seen); if (m.length) return m; }
    return [];
  }
  function findAttr(cls, name, seen = new Set()) {
    if (!cls || seen.has(cls)) return null;
    seen.add(cls);
    const a = cls.attributes.find((x) => x.name === name);
    if (a) return { attr: a, cls };
    for (const p of cls.parents) { const r = findAttr(p, name, seen); if (r) return r; }
    return null;
  }

  // ---- expression types. Result: {cls, isType} | {file} | {pkg} | {fn} | {external} | null
  const localOf = (scope, name) => { for (let s = scope; s; s = s.parentFn) if (s.locals.has(name)) return s.locals.get(name); return null; };
  const innerFn = (scope, name) => { for (let s = scope; s; s = s.parentFn) if (s.inner?.has(name)) return s.inner.get(name); return null; };
  const selfClass = (scope, file, clsName) => { for (let s = scope; s; s = s.parentFn) if (s.ownerCls) return s.ownerCls; return clsName ? file.classes.find((c) => c.name === clsName) || near(classIndex.get(`${file.family}:${clsName}`), file) : null; };

  const fromValue = (v, file, depth) => {
    if (!v || v.unknown) return null;
    if (v.type) { const c = typeIn(file, v.type); return c ? { cls: c } : { external: true }; }
    return v.chain ? typeOf(v.chain, v.fn, file, v.cls, depth + 1) : null;
  };
  const returned = (fn, depth) => {
    if (fn.isConstructor) return { cls: fn.ownerCls };
    if (fn.returns) { const t = /^(Self|self|static|this)$/.test(baseType(fn.returns)) ? fn.ownerCls : typeIn(fn.file, fn.returns); return t ? { cls: t } : { external: true }; }
    return null;
  };

  function typeOf(chain, scope, file, clsName, depth = 0) {
    if (depth > 12) return null;
    let cur = null;
    for (let i = 0; i < chain.length; i++) {
      const s = chain[i];
      if (i === 0) {
        if (s.n === '?') return null;
        if (s.n === 'this') { cur = { cls: s.new ? selfClass(scope, file, clsName) : selfClass(scope, file, clsName) }; if (!cur.cls) return null; continue; }
        if (s.n === 'super') { const c = selfClass(scope, file, clsName); if (!c || !c.parents.length) return { external: true }; cur = { cls: c.parents[0], super: c }; continue; }
        const v = !s.new && localOf(scope, s.n);
        if (v) { cur = s.call ? null : fromValue(v, file, depth); if (!cur) return null; continue; }
        if (!s.new && file.top.locals.has(s.n) && scope !== file.top) { cur = fromValue(file.top.locals.get(s.n), file, depth); if (!cur) return null; continue; }
        const own = selfClass(scope, file, clsName);
        if (own && !s.new && !s.call && IMPLICIT_THIS.has(file.lang)) { const a = findAttr(own, s.n); if (a) { cur = fromValue(a.attr, a.cls.file, depth); if (!cur) return null; continue; } }
        const hit = lookup(file, s.n);
        if (s.new) { cur = hit?.cls ? { cls: hit.cls } : { external: true }; continue; }
        if (s.call) {
          const m = own && IMPLICIT_THIS.has(file.lang) ? findMethods(own, s.n)[0] : null;
          if (m) cur = returned(m); else if (hit?.cls) cur = { cls: hit.cls }; else if (hit?.fn) cur = returned(hit.fn); else return hit ? { external: true } : null;
          if (!cur) return null;
          continue;
        }
        if (hit) { cur = hit.cls ? { cls: hit.cls, isType: true } : hit; continue; }
        // C++/Rust/C# namespaces: skip the qualifier when the next part is a known name.
        if (['c', 'rust', 'c_sharp', 'php', 'java', 'kotlin'].includes(file.family) && chain[i + 1] && lookup(file, chain[i + 1].n)) { chain = chain.slice(1); i = -1; cur = null; continue; }
        return file.imports.some((im) => im.local === s.n) || /^(console|Math|JSON|Object|Array|window|document|process|Promise|String|Number|Date|System|Console|std|fmt|os|sys|re|json|math|logging)$/.test(s.n) ? { external: true } : null;
      }
      if (!cur || cur.external) return cur;
      if (cur.file || cur.pkg) {
        const hit = cur.file ? exported(cur.file, s.n) : cur.pkg.map((x) => inFile(x, s.n)).find(Boolean);
        if (!hit) return { external: true };
        cur = hit.cls ? { cls: hit.cls, isType: !s.call } : hit.fn && s.call ? returned(hit.fn) : hit;
      } else if (cur.cls) {
        if (s.n === 'new' && s.call && file.family === 'ruby') { cur = { cls: cur.cls }; continue; }
        if (s.call) { const m = findMethods(cur.cls, s.n)[0]; cur = m ? returned(m) : null; } else {
          const a = findAttr(cur.cls, s.n);
          const nested = !a && classes.find((c) => c.name === s.n && c.outer === cur.cls.name && c.file === cur.cls.file);
          cur = a ? fromValue(a.attr, a.cls.file, depth) || null : nested ? { cls: nested, isType: true } : null;
        }
      } else return null;
    }
    return cur;
  }

  const pick = (list, args) => (args == null || list.length < 2 ? list[0] : list.find((m) => m.params.length === args) || list.find((m) => m.params.length > args) || list[0]);

  function resolve(call, scope, file) {
    const { chain, args } = call;
    const last = chain[chain.length - 1];
    if (chain.length === 1) {
      if (last.n === 'super' && last.call) { const p = file.family === 'python' ? null : selfClass(scope, file, call.cls)?.parents[0]; const r = p && ctor(p, args, 'call'); return r?.fn ? r : null; }
      if (last.n === 'this') { const c = selfClass(scope, file, call.cls); return last.new && c ? { to: c.id, kind: 'creates', cls: c } : null; }
      if (last.new) { const c = lookup(file, last.n)?.cls; return c ? ctor(c, args) : null; }
      const inner = innerFn(scope, last.n);
      if (inner) return { fn: inner[0] };
      if (localOf(scope, last.n)) return null;
      const own = selfClass(scope, file, call.cls);
      if (own && IMPLICIT_THIS.has(file.lang)) {
        const m = findMethods(own, last.n);
        if (m.length) return { fn: pick(m, args) };
        const outer = own.outer && file.classes.find((c) => c.name === own.outer);
        const om = outer ? findMethods(outer, last.n) : [];
        if (om.length) return { fn: pick(om, args) };
      }
      if (file.family === 'ruby' && last.bare && last.n === 'new') return own ? ctor(own, args) : null;
      if (file.family === 'ruby' && last.n === 'new' && own) return ctor(own, args);
      const hit = lookup(file, last.n);
      if (hit?.cls) return ctor(hit.cls, args);
      return hit?.fn ? { fn: pick(hit.fns || [hit.fn], args) } : null;
    }
    if (file.family === 'js') {
      const at = near(pathIndex.get(chain.map((c) => c.n).join('.')), file);
      if (at) return at.isConstructor ? ctor(at.ownerCls, args) : { fn: at };
    }
    const prefix = chain.slice(0, -1);
    let t = typeOf(prefix, scope, file, call.cls);
    if (t?.cls) {
      if (last.n === 'new' && file.family === 'ruby') return ctor(t.cls, args);
      const m = t.super ? t.super.parents.map((p) => findMethods(p, last.n)).find((x) => x.length) || [] : findMethods(t.cls, last.n);
      if (m.length) return { fn: pick(m, args) };
      const nested = t.isType && classes.find((c) => c.name === last.n && c.outer === t.cls.name && c.file === t.cls.file);
      return nested ? ctor(nested, args) : null;
    }
    if (t?.file || t?.pkg) {
      const hit = t.file ? exported(t.file, last.n) : t.pkg.map((x) => inFile(x, last.n)).find(Boolean);
      return hit?.cls ? ctor(hit.cls, args) : hit?.fn ? { fn: pick(hit.fns || [hit.fn], args) } : null;
    }
    if (t?.external && !(file.family === 'rust' || file.family === 'c')) return null;
    // `ns::helper()`, `crate::util::helper()`: the qualifier is only a path.
    if (['rust', 'c', 'c_sharp', 'php', 'java', 'kotlin'].includes(file.family) && prefix.every((p) => !p.call && !p.new) && !localOf(scope, prefix[0].n) && !['this', 'super', '?'].includes(prefix[0].n) && (file.family === 'rust' || file.family === 'c' || prefix.length > 1)) {
      const hit = lookup(file, last.n);
      if (hit?.fn || hit?.cls) { const isPath = file.family !== 'c' || !file.topFns.get(prefix[0].n); if (isPath) return hit.cls ? ctor(hit.cls, args) : { fn: hit.fn }; }
    }
    if (t?.external || call.kind === 'ref') return null;
    // Receiver type unknown. Only one method in the project has this name: a likely match.
    const cands = methodIndex.get(`${file.family}:${last.n}`) || [];
    if (cands.length === 1 && !COMMON.has(last.n) && last.n.length > 3 && cands[0].ownerCls.kind !== 'type' && (args == null || args <= cands[0].params.length)) return { fn: cands[0], guess: true };
    return null;
  }
  const ctor = (cls, args, kind = 'creates') => {
    const list = [...cls.methods.values()].flat().filter((m) => m.isConstructor && !(cls.file.family === 'rust'));
    return { fn: list.length ? pick(list, args) : null, to: cls.id, cls, kind };
  };

  for (const file of files) for (const scope of [file.top, ...file.functions]) {
    for (const call of scope.calls) {
      const r = resolve(call, scope, file);
      if (!r) { if (call.kind === 'call') scope.external = (scope.external || new Set()).add(call.chain.map((s) => s.n).join('.')); continue; }
      const kind = r.kind || (call.kind === 'ref' ? 'ref' : 'call');
      if (call.kind === 'ref' && r.cls) continue;
      const to = r.fn ? r.fn.id : r.to;
      if (scope === file.top) { scope.used = true; scope.id ||= uid(`${file.path}#(top level)`); }
      addEdge(scope.id, to, kind === 'creates' ? 'creates' : kind, call.line, r.guess ? { guess: true } : null);
    }
  }
  // Passing a function is already implied by calling it from the same place.
  for (const [k, e] of edges) if (e.kind === 'ref' && edges.has(`${e.from}|${e.to}|call`)) edges.delete(k);

  // ---- fields that hold other project types
  const typeWords = (text) => [...new Set(text.match(/[A-Za-z_$][\w$]*/g) || [])];
  for (const c of classes) for (const a of c.attributes) {
    if (a.embedded || a.literal) continue;
    const held = a.type ? typeWords(a.type).map((w) => classNamed(c.file, w)).filter(Boolean) : [fromValue(a, c.file, 0)].filter((t) => t?.cls && !t.isType).map((t) => t.cls);
    if (!a.type && held[0]) a.type = held[0].name;
    for (const h of held) if (h !== c) addEdge(c.id, h.id, 'has', null, { label: a.name });
  }

  // ---- methods that stand in for one declared by a parent class or interface
  for (const c of classes) for (const m of [...c.methods.values()].flat()) {
    if (m.isConstructor) continue;
    for (const p of [...c.parents, ...(c.satisfies || [])]) { const o = findMethods(p, m.name)[0]; if (o && o !== m) { m.overrides = o; break; } }
  }

  // ---- output: plain JSON
  const vis = (v) => v || 'public';
  const usedTypes = new Set([...edges.values()].flatMap((e) => [e.from, e.to]));
  const nodes = [];
  for (const c of classes) {
    if (c.onlyIfUsed && !c.methods.size && !usedTypes.has(c.id)) continue;
    nodes.push({ id: c.id, type: 'class', kind: c.kind, name: c.name, file: c.file.path, line: c.line, endLine: c.endLine, doc: c.doc || '', abstract: !!c.abstract, externalBases: c.externalBases,
      attributes: c.attributes.map((a) => ({ name: a.name, type: a.type || '', visibility: vis(a.visibility), static: !!a.static, literal: !!a.literal })) });
  }
  for (const fn of functions) nodes.push({ id: fn.id, type: 'function', name: fn.name, file: fn.file.path, line: fn.line, endLine: fn.endLine, doc: fn.doc || '', owner: fn.ownerCls ? fn.ownerCls.id : null, parent: fn.parentFn && !fn.ownerCls ? fn.parentFn.id || null : null,
    params: fn.params.map((p) => ({ name: p.name, type: p.type || '', optional: !!p.optional })), returns: fn.returns || '', visibility: vis(fn.visibility), static: !!fn.static, abstract: !!fn.abstract, async: !!fn.async, isConstructor: !!fn.isConstructor, overrides: fn.overrides ? fn.overrides.id : null, external: [...(fn.external || [])].slice(0, 40) });
  for (const file of files) if (file.top.used) nodes.push({ id: file.top.id, type: 'function', topLevel: true, name: '(top level)', file: file.path, line: 1, endLine: file.top.endLine, doc: 'Code that runs when this file is loaded.', owner: null, parent: null, params: [], returns: '', visibility: 'public', external: [] });
  return {
    version: 1, ...meta,
    files: files.map((x) => ({ path: x.path, language: LANGUAGES[x.lang].label, lines: x.top.endLine, hasError: !!x.hasError })),
    nodes, edges: [...edges.values()].map((e) => ({ ...e, lines: e.lines.slice(0, 50) })),
  };
}
module.exports = { link };
