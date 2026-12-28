#!/usr/bin/env node
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { parseArgs } = require('util');
const { analyze, toHtml, toMermaid, toPlantUml, supportedExtensions } = require('./index');

const HELP = `Usage: code-uml <file or folder> [options]

  code-uml src/app.py               diagram one file and what it links to nearby
  code-uml src/app.py --root .      same, looking for links across the whole project
  code-uml .                        diagram a project

Options:
  -o, --out <file>     where to write (.html, .mmd, .puml or .json picks the format)
  -f, --format <name>  html (default), mermaid, plantuml or json
  -r, --root <folder>  project folder to search for links when given one file
      --limit <n>      most files to read (default 3000)
      --no-open        do not open the diagram in the browser
  -h, --help           show this help

Reads: ${supportedExtensions().join(' ')}`;

async function main() {
  const { values: v, positionals } = parseArgs({ allowPositionals: true, allowNegative: true, options: { out: { type: 'string', short: 'o' }, format: { type: 'string', short: 'f' }, root: { type: 'string', short: 'r' }, limit: { type: 'string' }, open: { type: 'boolean', default: true }, help: { type: 'boolean', short: 'h' } } });
  if (v.help || !positionals.length) { console.log(HELP); process.exitCode = v.help ? 0 : 1; return; }
  const FORMATS = { html: toHtml, mermaid: toMermaid, plantuml: toPlantUml, json: (m) => JSON.stringify(m, null, 2) };
  const format = v.format || { '.mmd': 'mermaid', '.puml': 'plantuml', '.json': 'json' }[path.extname(v.out || '').toLowerCase()] || 'html';
  if (!FORMATS[format]) throw new Error(`Unknown format "${format}". Use html, mermaid, plantuml or json.`);
  if (v.limit && !(Number(v.limit) > 0)) throw new Error('--limit needs a number above 0.');
  const target = positionals[0];
  const root = v.root || (fs.existsSync(target) && fs.statSync(target).isFile() ? path.dirname(path.resolve(target)) : undefined);
  const tty = process.stderr.isTTY;
  const model = await analyze(target, { root, limit: v.limit && Number(v.limit), onProgress: (d, t) => tty && process.stderr.write(`\rReading ${d} of ${t} files`) });
  if (tty) process.stderr.write('\r\x1b[K');
  const text = FORMATS[format](model);
  if (format !== 'html' && !v.out) { process.stdout.write(text); return; }
  const name = (model.focus ? path.basename(model.focus) : model.name).replace(/[^\w.-]+/g, '-');
  const out = path.resolve(v.out || path.join(os.tmpdir(), 'code-uml', `${name}.html`));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, text);
  console.error(`${model.files.length} files, ${model.nodes.filter((n) => n.type === 'function' && !n.topLevel).length} functions, ${model.edges.length} links`);
  for (const s of model.skipped.slice(0, 5)) console.error(`Skipped ${s.path}: ${s.reason}`);
  if (model.omitted) console.error(`${model.omitted} files left out; raise --limit to include them.`);
  console.log(out);
  if (format === 'html' && v.open && process.stdout.isTTY) {
    const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [out]] : process.platform === 'darwin' ? ['open', [out]] : ['xdg-open', [out]];
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  }
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
