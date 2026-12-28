'use strict';
const path = require('path');

const LANGUAGES = {
  javascript: { label: 'JavaScript', family: 'js', ext: ['.js', '.jsx', '.mjs', '.cjs'] },
  typescript: { label: 'TypeScript', family: 'js', ext: ['.ts', '.mts', '.cts'] },
  tsx: { label: 'TypeScript', family: 'js', ext: ['.tsx'] },
  python: { label: 'Python', family: 'python', ext: ['.py', '.pyw'] },
  java: { label: 'Java', family: 'java', ext: ['.java'] },
  c_sharp: { label: 'C#', family: 'c_sharp', ext: ['.cs'] },
  c: { label: 'C', family: 'c', ext: ['.c'] },
  cpp: { label: 'C++', family: 'c', ext: ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx', '.h', '.ino'] },
  go: { label: 'Go', family: 'go', ext: ['.go'] },
  rust: { label: 'Rust', family: 'rust', ext: ['.rs'] },
  php: { label: 'PHP', family: 'php', ext: ['.php'] },
  ruby: { label: 'Ruby', family: 'ruby', ext: ['.rb', '.rake'] },
  kotlin: { label: 'Kotlin', family: 'kotlin', ext: ['.kt', '.kts'] },
  swift: { label: 'Swift', family: 'swift', ext: ['.swift'] },
};
// Files whose code sits in <script> blocks.
const EMBEDDED = new Set(['.vue', '.svelte', '.html', '.htm']);
const byExt = new Map();
for (const [id, l] of Object.entries(LANGUAGES)) for (const e of l.ext) byExt.set(e, id);

const languageOf = (file) => {
  const ext = path.extname(file).toLowerCase();
  return byExt.get(ext) || (EMBEDDED.has(ext) ? 'typescript' : null);
};

/** Blanks everything outside <script>, so line numbers still match the file. */
function scriptOnly(source) {
  const blank = (s) => s.replace(/[^\r\n]/g, ' ');
  let out = ''; let at = 0;
  for (const m of source.matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script\s*>/gi)) {
    if (/type\s*=\s*["'](?!module|text\/javascript|text\/babel)/i.test(m[1])) continue;
    const start = m.index + m[1].length;
    out += blank(source.slice(at, start)) + m[2];
    at = start + m[2].length;
  }
  return out + blank(source.slice(at));
}
const isEmbedded = (file) => EMBEDDED.has(path.extname(file).toLowerCase());
const supportedExtensions = () => [...byExt.keys(), ...EMBEDDED];

module.exports = { LANGUAGES, languageOf, scriptOnly, isEmbedded, supportedExtensions };
