'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { languageOf } = require('./languages');

const SKIP_DIRS = new Set(['node_modules', 'bower_components', 'dist', 'build', 'out', 'bin', 'obj', 'target', 'vendor', 'venv', 'env', '__pycache__', 'site-packages', 'coverage', 'Pods', 'DerivedData', 'third_party']);
const SKIP_FILE = /(\.min\.|\.bundle\.|\.d\.[mc]?ts$|\.designer\.cs$|\.g\.cs$|_pb2\.py$|\.pb\.go$)/i;
const MAX_BYTES = 1024 * 1024;

const skipped = (rel) => rel.split('/').slice(0, -1).some((d) => SKIP_DIRS.has(d) || (d.startsWith('.') && d !== '.')) || SKIP_FILE.test(rel);

function gitFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    return out.toString('utf8').split('\0').filter(Boolean);
  } catch { return null; }
}

function walk(root, rel = '', out = []) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(root, p, out); } else if (e.isFile()) out.push(p);
  }
  return out;
}

/** Source files under root as forward-slash relative paths, honouring .gitignore when there is one. */
function findFiles(root, limit = 3000) {
  const listed = gitFiles(root);
  const all = [...new Set(listed && listed.length ? listed : walk(root))].filter((p) => languageOf(p) && !skipped(p)).sort();
  return { files: all.slice(0, limit), omitted: Math.max(0, all.length - limit) };
}

function readSource(abs) {
  const st = fs.statSync(abs);
  if (st.size > MAX_BYTES) return { skip: 'larger than 1 MB' };
  const source = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
  if (source.length > 20000 && source.length / (source.split('\n').length) > 400) return { skip: 'minified' };
  return { source };
}
module.exports = { findFiles, readSource };
