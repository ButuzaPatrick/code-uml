'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { analyze, toHtml, toMermaid, toPlantUml } = require('../src');

const short = (id) => id.split('#').slice(1).join('#');
const links = (m) => new Set(m.edges.map((e) => `${short(e.from)} ${e.kind} ${short(e.to)}`));
const has = (m, ...want) => { const l = links(m); for (const w of want) assert.ok(l.has(w), `missing "${w}" in\n${[...l].join('\n')}`); };
const lacks = (m, ...not) => { const l = links(m); for (const w of not) assert.ok(!l.has(w), `unexpected "${w}"`); };

/** Write files to a temp folder, analyse, clean up. */
async function project(t, files, options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-uml-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [p, s] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), s); }
  return analyze(options?.file ? path.join(dir, options.file) : dir, options?.file ? { root: dir } : {});
}

const EXPECT = {
  py: ['Dog extends Base', 'Dog._bark call Toy.squeak', 'Dog._bark call Base.run', 'Base.run call Base.step', 'main creates Dog.__init__', 'main call Dog._bark', 'main call main.inner', 'Dog has Toy'],
  ts: ['Base implements Animal', 'Dog extends Base', 'Dog.bark call Base.speak', 'Base.speak call Toy.squeak', 'main call Dog.bark', 'main call go', 'go ref helper2', 'Base has Toy'],
  java: ['Base implements Animal', 'Dog extends Base', 'Dog.speak call Base.step', 'Dog.speak call Toy.squeak', 'Dog.speak creates Dog.Dog', 'Dog has Toy'],
  cs: ['Base implements IAnimal', 'Dog extends Base', 'Dog.Bark call Toy.Squeak', 'Dog.Bark call Base.Speak', 'Dog.Bark call Dog.Calc', 'Dog has Toy'],
  c: ['name_of call add', 'main call name_of', 'main call add'],
  cpp: ['Dog extends Base', 'Dog.speak call Toy.squeak', 'Dog.speak call Base.step', 'main creates Dog.Dog', 'main call Dog.speak', 'main call id', 'Dog has Toy'],
  go: ['Dog extends Base', 'Dog implements Animal', 'Dog.Speak call Toy.Squeak', 'NewDog creates Dog', 'main call NewDog', 'Dog has Toy'],
  rs: ['Dog implements Animal', 'Dog.speak call Toy.squeak', 'main call Dog.new', 'main call Dog.speak', 'main call go', 'Dog has Toy'],
  php: ['Base implements Animal', 'Dog extends Base', 'Dog.speak call Base.step', 'Dog.speak call Toy.squeak', 'Dog.speak call go', 'Dog has Toy'],
  rb: ['Dog extends Base', 'Dog extends Walks', 'Base.speak call Base.step', 'Dog.bark call Toy.squeak', 'Dog.bark creates Dog.initialize', 'Base.step call helper'],
  kt: ['Dog extends Base', 'Dog implements Animal', 'Dog.bark call Toy.squeak', 'main call go', 'main call Toy.make', 'Dog has Toy'],
  swift: ['Base implements Animal', 'Dog extends Base', 'Dog.bark call Toy.squeak', 'Dog.bark creates Dog.init', 'Dog.bark call go', 'Dog has Toy'],
};
for (const [ext, want] of Object.entries(EXPECT)) {
  test(`${ext}: classes, calls and relationships`, async () => has(await analyze(path.join(__dirname, `../samples/langs/a.${ext}`)), ...want));
}

test('TypeScript: links across files, through typed fields and namespace imports', async () => {
  const m = await analyze(path.join(__dirname, '../samples/shop'));
  has(m, 'Checkout.pay call PaymentGateway.charge', 'Checkout.pay call Cart.total', 'Checkout.pay call log', 'main ref onError', 'DiscountedProduct.price call Product.price', 'DiscountedProduct.constructor call Product.constructor', '(top level) call main');
  assert.equal(m.nodes.find((n) => n.id.endsWith('StripeGateway.charge')).overrides, 'services/payments.ts#PaymentGateway.charge');
  assert.equal(m.skipped.length, 0);
});

test('JavaScript: CommonJS, re-exports, default exports, aliases and JSX', async (t) => {
  const m = await project(t, {
    'lib/a.js': 'function one() {}\nconst two = () => one();\nmodule.exports = { one, renamed: two };',
    'lib/index.js': "export { deep as shallow } from './deep.js';\nexport * from './deep.js';",
    'lib/deep.js': 'export function deep() {}\nexport default function main() {}',
    'use.js': "const { renamed } = require('./lib/a');\nconst a = require('./lib/a');\nfunction go() { renamed(); a.one(); }",
    'esm.js': "import { shallow } from './lib';\nimport anything from './lib/deep.js';\nexport function run() { shallow(); anything(); }",
    'App.jsx': "import { Button } from './Button';\nexport function App() { const save = () => {}; return <Button onClick={save} />; }",
    'Button.jsx': 'export const Button = ({ onClick }) => <button onClick={onClick}>x</button>;',
  });
  has(m, 'two call one', 'go call two', 'go call one', 'run call deep', 'run call main', 'App call Button', 'App ref App.save');
});

test('JavaScript: prototype classes and dotted namespaces', async (t) => {
  const m = await project(t, {
    'old.js': 'var app = {};\nfunction Dog(n) { this.n = n; this.bark(); }\nDog.prototype.bark = function () { app.say("x"); };\nDog.prototype.run = function () { var that = this; setTimeout(function () { that.bark(); }, 1); };\napp.say = function (s) {};\nfunction go() { var d = new Dog("a"); d.run(); }\nfunction Cat() {}\nCat.prototype = { meow: function () { this.purr(); }, purr() {} };',
  });
  has(m, 'Dog.Dog call Dog.bark', 'Dog.bark call say', 'Dog.run call Dog.bark', 'go creates Dog.Dog', 'go call Dog.run', 'Cat.meow call Cat.purr');
});

test('Python: relative, package and module imports', async (t) => {
  const m = await project(t, {
    'pkg/__init__.py': 'from .core import work', 'pkg/core.py': 'def work(): pass\nclass Tool:\n    def use(self): pass',
    'pkg/sub/deep.py': 'from ..core import Tool\ndef go(t: Tool):\n    t.use()', 'app.py': 'import pkg\nfrom pkg import core as c\ndef main():\n    pkg.work()\n    c.work()\n    c.Tool().use()',
  });
  has(m, 'go call Tool.use', 'main call work', 'main creates Tool', 'main call Tool.use');
});

test('C++: a header declaration and its source file body are one method', async (t) => {
  const m = await project(t, { 'dog.h': 'class Dog {\n public:\n  void bark();\n private:\n  int age();\n};', 'dog.cpp': '#include "dog.h"\nvoid Dog::bark() { age(); }\nint Dog::age() { return 1; }' });
  const methods = m.nodes.filter((n) => n.type === 'function');
  assert.equal(methods.length, 2);
  assert.equal(methods.find((n) => n.name === 'age').visibility, 'private');
  has(m, 'Dog.bark call Dog.age');
});

test('unrelated names are not linked', async (t) => {
  const m = await project(t, {
    'a.py': 'def save(): pass\nclass Repo:\n    def get(self): pass\n    def refresh_all(self): pass',
    'b.py': 'import requests\ndef run(save, thing):\n    save()\n    requests.get("x")\n    thing.get()\n    thing.refresh_all()\n    other()\n    save2()',
  });
  lacks(m, 'run call save', 'run call Repo.get');
  has(m, 'run call Repo.refresh_all');
  assert.equal(m.edges.find((e) => e.to.endsWith('refresh_all')).guess, true);
});

test('Vue scripts keep their line numbers', async (t) => {
  const m = await project(t, { 'A.vue': '<template>\n  <p/>\n</template>\n<script setup lang="ts">\nfunction hi() { there(); }\nfunction there() {}\n</script>' });
  assert.equal(m.nodes.find((n) => n.name === 'hi').line, 5);
  has(m, 'hi call there');
});

test('one file: finds callers elsewhere; outputs are well formed', async (t) => {
  const m = await project(t, { 'a.js': "export function f() { return '</script><!--'; }", 'b.js': "import { f } from './a';\n/** Says </script> hi */\nexport function g() { f(); }", 'node_modules/x/i.js': 'function no() {}' }, { file: 'a.js' });
  assert.equal(m.focus, 'a.js');
  assert.deepEqual(m.files.map((f) => f.path), ['a.js', 'b.js']);
  has(m, 'g call f');
  const html = toHtml(m, { nonce: 'n1' });
  assert.equal((html.match(/<\/script>/g) || []).length, 3);
  assert.ok(!/\{\{\w+\}\}/.test(html.slice(0, 600)));
  assert.match(toMermaid(m), /^classDiagram/);
  assert.match(toPlantUml(m), /@enduml\s*$/);
});

test('clear errors for missing, unsupported and empty input', async (t) => {
  await assert.rejects(analyze('nope.py'), /Not found/);
  await assert.rejects(project(t, { 'a.xyz': 'x' }, { file: 'a.xyz' }), /not supported/);
  await assert.rejects(project(t, { 'readme.txt': 'x' }), /No supported source files/);
  const m = await project(t, { 'broken.py': 'def ok(): pass\ndef broken(:\n' });
  assert.ok(m.files[0].hasError);
});
