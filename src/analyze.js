'use strict';
const fs = require('fs');
const path = require('path');
const { findFiles, readSource } = require('./files');
const { languageOf, scriptOnly, isEmbedded, supportedExtensions } = require('./languages');
const { parseFacts } = require('./parser');
const { link } = require('./link');

const slash = (p) => p.split(path.sep).join('/');

/**
 * Read a file or a folder and return its functions, classes and relationships.
 * For a file, pass `root` to also find what the rest of the project does with it.
 * @param {string} target file or folder
 * @param {{root?: string, limit?: number, onProgress?: (done: number, total: number) => void}} [options]
 */
async function analyze(target, options = {}) {
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) throw new Error(`Not found: ${abs}`);
  const isFile = fs.statSync(abs).isFile();
  const root = path.resolve(options.root || (isFile ? path.dirname(abs) : abs));
  let focus = null;
  let found = { files: [], omitted: 0 };
  if (!isFile || options.root) found = findFiles(isFile ? root : abs === root ? root : abs, options.limit);
  if (!isFile && abs !== root) found.files = found.files.map((p) => slash(path.relative(root, path.join(abs, p))));
  if (isFile) {
    focus = slash(path.relative(root, abs));
    if (!languageOf(abs)) throw new Error(`"${path.extname(abs) || path.basename(abs)}" files are not supported. Supported: ${supportedExtensions().join(' ')}`);
    if (!found.files.includes(focus)) found.files.push(focus);
  }
  const files = [];
  const skipped = [];
  for (const [i, rel] of found.files.entries()) {
    options.onProgress?.(i + 1, found.files.length);
    try {
      const { source, skip } = readSource(path.resolve(root, rel));
      if (skip) { skipped.push({ path: rel, reason: skip }); continue; }
      const lang = languageOf(rel);
      const facts = await parseFacts(isEmbedded(rel) ? scriptOnly(source) : source, lang);
      if (isEmbedded(rel) && !facts.functions.length && !facts.classes.length && rel !== focus) continue;
      files.push({ path: rel, lang, ...facts });
    } catch (e) { skipped.push({ path: rel, reason: e.message }); }
  }
  if (!files.length) throw new Error(skipped.length ? `Nothing could be read: ${skipped[0].path} (${skipped[0].reason})` : `No supported source files in ${abs}`);
  return link(files, { name: path.basename(root), root: slash(root), focus, skipped, omitted: found.omitted });
}

module.exports = { analyzeHere: analyze };
