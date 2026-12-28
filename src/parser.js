'use strict';
const path = require('path');
const { extract } = require('./extract');

const Parser = require('web-tree-sitter');
const grammarDir = path.join(path.dirname(require.resolve('tree-sitter-wasms/package.json')), 'out');
const parsers = new Map();
let ready;

async function parserFor(lang) {
  await (ready ||= Parser.init());
  if (!parsers.has(lang)) {
    parsers.set(lang, Parser.Language.load(path.join(grammarDir, `tree-sitter-${lang}.wasm`)).then((g) => { const p = new Parser(); p.setLanguage(g); return p; }));
  }
  return parsers.get(lang);
}

async function parseFacts(source, lang) {
  const parser = await parserFor(lang);
  const tree = parser.parse(source);
  try { return { ...extract(tree.rootNode, lang, source), hasError: tree.rootNode.hasError }; } finally { tree.delete(); }
}
module.exports = { parseFacts };
