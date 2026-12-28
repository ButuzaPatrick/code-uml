'use strict';
const path = require('path');
const { fork } = require('child_process');
const { toHtml, toMermaid, toPlantUml } = require('./render');
const { supportedExtensions } = require('./languages');

/**
 * Read a file or folder and return its functions, classes and relationships.
 *
 * Parsing runs in a child process started with --liftoff-only: V8's optimising
 * compiler can exhaust memory on the larger grammars (Kotlin, Swift, C++), which
 * would take the whole host process down.
 *
 * @param {string} target file or folder
 * @param {object} [options]
 * @param {string} [options.root] project folder; for a file, also finds who uses it elsewhere
 * @param {number} [options.limit=3000] most files to read
 * @param {(done: number, total: number) => void} [options.onProgress]
 * @param {AbortSignal} [options.signal]
 */
function analyze(target, { onProgress, signal, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = fork(path.join(__dirname, 'worker.js'), [], { execArgv: ['--liftoff-only', '--max-old-space-size=4096'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced' });
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => { if (settled) return; settled = true; signal?.removeEventListener('abort', abort); fn(value); };
    const abort = () => { child.kill(); finish(reject, new Error('Cancelled')); };
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort);
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.on('message', (m) => {
      if (m.progress) onProgress?.(...m.progress);
      else if (m.error) finish(reject, new Error(m.error));
      else finish(resolve, m.model);
    });
    child.on('error', (e) => finish(reject, e));
    child.on('exit', (code) => finish(reject, new Error(`The parser stopped unexpectedly (exit code ${code}). ${stderr.trim().split('\n')[0] || ''}`.trim())));
    child.send({ target: path.resolve(target), options });
  });
}

module.exports = { analyze, toHtml, toMermaid, toPlantUml, supportedExtensions };
