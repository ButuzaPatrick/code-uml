'use strict';
const fs = require('fs');
const path = require('path');

const media = (f) => fs.readFileSync(path.join(__dirname, '..', 'media', f), 'utf8');
const inline = (s) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

/** One self-contained page: no network, no server. */
function toHtml(model, options = {}) {
  const elk = fs.readFileSync(require.resolve('elkjs/lib/elk.bundled.js'), 'utf8');
  const nonce = options.nonce ? ` nonce="${options.nonce}"` : '';
  const csp = options.nonce ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'nonce-${options.nonce}';">` : '';
  const parts = {
    CSP: csp, TITLE: String(model.focus || model.name).replace(/[<>&]/g, ''), STYLE: media('view.css'),
    SCRIPTS: `<script${nonce}>window.CODE_UML=${JSON.stringify(model).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, ' ')};</script>\n<script${nonce}>${inline(elk)}</script>\n<script${nonce}>${inline(media('view.js'))}</script>`,
  };
  return media('view.html').replace(/\{\{(\w+)\}\}/g, (_, k) => parts[k]);
}

/** Limit a model to one file plus the outside functions it touches. */
function scoped(model, only) {
  if (!only) return model;
  const own = new Set(model.nodes.filter((n) => n.file === only).map((n) => n.id));
  const edges = model.edges.filter((e) => own.has(e.from) || own.has(e.to));
  const keep = new Set([...own, ...edges.flatMap((e) => [e.from, e.to])]);
  for (const n of model.nodes) if (keep.has(n.id) && n.owner) keep.add(n.owner);
  return { ...model, nodes: model.nodes.filter((n) => keep.has(n.id)), edges, files: model.files.filter((f) => model.nodes.some((n) => n.file === f.path && keep.has(n.id))) };
}
const SIGN = { public: '+', private: '-', protected: '#', package: '~', internal: '~' };

function toMermaid(model, only = model.focus) {
  const m = scoped(model, only);
  const alias = new Map(m.nodes.map((n, i) => [n.id, `n${i}`]));
  const byId = new Map(m.nodes.map((n) => [n.id, n]));
  const clean = (s) => s.replace(/[{}<>~"`;\n]/g, (c) => ({ '<': '‹', '>': '›' }[c] || '')).replace(/[()]/g, ' ').trim();
  const out = ['classDiagram', 'direction LR'];
  const mod = (f) => 'm' + m.files.findIndex((x) => x.path === f);
  for (const f of m.files) {
    const free = m.nodes.filter((n) => n.file === f.path && n.type === 'function' && !n.owner);
    if (!free.length) continue;
    out.push(`class ${mod(f.path)}["${f.path}"] {`, '  <<module>>');
    for (const n of free) out.push(`  +${clean(n.name)}(${n.params.map((p) => clean(p.name)).join(', ')})${n.returns ? ' ' + clean(n.returns) : ''}`);
    out.push('}');
  }
  for (const c of m.nodes.filter((n) => n.type === 'class')) {
    out.push(`class ${alias.get(c.id)}["${c.name}"] {`);
    if (c.kind !== 'class') out.push(`  <<${c.kind}>>`);
    for (const a of c.attributes) out.push(`  ${a.literal ? '' : SIGN[a.visibility]}${clean(a.name)}${a.type ? ' ' + clean(a.type) : ''}`);
    for (const n of m.nodes.filter((x) => x.owner === c.id)) out.push(`  ${SIGN[n.visibility]}${clean(n.name)}(${n.params.map((p) => clean(p.name)).join(', ')})${n.returns ? ' ' + clean(n.returns) : ''}`);
    out.push('}');
  }
  const box = (id) => { const n = byId.get(id); return n.type === 'class' ? alias.get(id) : n.owner ? alias.get(n.owner) : mod(n.file); };
  const arrow = { extends: '--|>', implements: '..|>', has: 'o--', creates: '..>', call: '-->', ref: '..>' };
  const seen = new Map();
  for (const e of m.edges) {
    const a = box(e.from); const b = box(e.to);
    if (!a || !b || (a === b && e.kind !== 'call')) continue;
    const k = `${a} ${arrow[e.kind]} ${b}`;
    if (!seen.has(k)) seen.set(k, new Set());
    const word = ['call', 'ref'].includes(e.kind) ? clean(byId.get(e.to).name) : e.kind === 'creates' ? 'creates' : '';
    if (word) seen.get(k).add(word);
  }
  for (const [k, w] of seen) { const l = [...w]; out.push(k + (l.length ? ` : ${l.slice(0, 3).join(', ')}${l.length > 3 ? ` +${l.length - 3}` : ''}` : '')); }
  return out.join('\n') + '\n';
}

function toPlantUml(model, only = model.focus) {
  const m = scoped(model, only);
  const alias = new Map(m.nodes.map((n, i) => [n.id, `n${i}`]));
  const q = (s) => s.replace(/"/g, "'").replace(/\n/g, ' ');
  const out = ['@startuml', 'left to right direction', 'skinparam shadowing false', 'hide empty members'];
  const sig = (n) => `${n.abstract ? '{abstract} ' : ''}${n.static ? '{static} ' : ''}${SIGN[n.visibility]}${n.name}(${n.params.map((p) => p.name + (p.type ? `: ${p.type}` : '')).join(', ')})${n.returns ? ` : ${n.returns}` : ''}`;
  for (const f of m.files) {
    out.push(`package "${q(f.path)}" {`);
    for (const n of m.nodes.filter((x) => x.file === f.path)) {
      if (n.type === 'class') {
        const word = n.kind === 'interface' ? 'interface' : n.kind === 'enum' ? 'enum' : 'class';
        out.push(`  ${n.abstract ? 'abstract ' : ''}${word} "${q(n.name)}" as ${alias.get(n.id)}${['class', 'interface', 'enum'].includes(n.kind) ? '' : ` <<${n.kind}>>`} {`);
        for (const a of n.attributes) out.push(`    ${a.literal ? '' : SIGN[a.visibility]}${q(a.name)}${a.type ? `: ${q(a.type)}` : ''}`);
        for (const x of m.nodes.filter((y) => y.owner === n.id)) out.push(`    ${q(sig(x))}`);
        out.push('  }');
      } else if (!n.owner) out.push(`  class "${q(n.name)}(${n.params.map((p) => p.name).join(', ')})" as ${alias.get(n.id)} <<function>>`);
    }
    out.push('}');
  }
  const byId = new Map(m.nodes.map((n) => [n.id, n]));
  const end = (id) => { const n = byId.get(id); return n.owner ? alias.get(n.owner) : alias.get(id); };
  const arrow = { extends: '--|>', implements: '..|>', has: 'o--', creates: '..>', call: '-->', ref: '..>' };
  const lines = new Set();
  for (const e of m.edges) if (byId.has(e.from) && byId.has(e.to)) lines.add(`${end(e.from)} ${arrow[e.kind]} ${end(e.to)}${['call', 'ref'].includes(e.kind) && byId.get(e.to).owner ? ` : ${byId.get(e.to).name}` : e.kind === 'creates' ? ' : «create»' : ''}`);
  return [...out, ...lines, '@enduml'].join('\n') + '\n';
}
module.exports = { toHtml, toMermaid, toPlantUml };
