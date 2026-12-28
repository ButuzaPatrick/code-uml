'use strict';
// Turns one syntax tree into plain facts: classes, functions, calls, imports.
// Nothing here looks at other files; link.js joins the facts together.

const squash = (s) => (s || '').replace(/\s+/g, ' ').trim();
const f = (n, name) => (n ? n.childForFieldName(name) : null);
const kids = (n) => (n ? n.namedChildren.filter(Boolean) : []);
const kid = (n, ...types) => kids(n).find((c) => types.includes(c.type)) || null;
const line = (n) => n.startPosition.row + 1;
const lastPart = (s) => s.split(/::|->|[.\\]/).pop();

const NAME_TYPES = new Set(['identifier', 'simple_identifier', 'type_identifier', 'constant', 'name', 'field_identifier',
  'property_identifier', 'private_property_identifier', 'namespace_identifier', 'package_identifier', 'destructor_name',
  'shorthand_property_identifier', 'crate', 'user_type', 'named_type', 'qualified_name', 'namespace_name', 'dotted_name', 'type']);
const MEMBER_TYPES = new Set(['member_expression', 'attribute', 'field_access', 'member_access_expression', 'field_expression',
  'nullsafe_member_access_expression', 'selector_expression', 'scoped_identifier', 'qualified_identifier', 'scope_resolution',
  'navigation_expression', 'scoped_type_identifier', 'nested_type_identifier', 'nested_identifier', 'qualified_type',
  'scoped_property_access_expression', 'class_constant_access_expression']);
const CALL_TYPES = new Set(['call_expression', 'call', 'method_invocation', 'invocation_expression', 'function_call_expression',
  'member_call_expression', 'nullsafe_member_call_expression', 'scoped_call_expression']);
const NEW_TYPES = new Set(['new_expression', 'object_creation_expression', 'composite_literal', 'struct_expression']);
const WRAPPERS = new Set(['parenthesized_expression', 'await_expression', 'await', 'non_null_expression', 'pointer_expression',
  'unary_expression', 'reference_expression', 'try_expression', 'satisfies_expression', 'expression_list', 'postfix_expression',
  'optional_chaining_expression', 'argument', 'value_argument', 'directly_assignable_expression', 'equals_value_clause',
  'initializer_list', 'expression_statement']);
const GENERIC = new Set(['template_function', 'template_method', 'template_type', 'generic_function', 'generic_name', 'generic_type',
  'generic_type_with_turbofish', 'instantiation_expression']);
const ARG_LISTS = new Set(['arguments', 'argument_list', 'value_arguments']);
const FN_VALUES = new Set(['arrow_function', 'function_expression', 'function', 'generator_function']);
const FN_WRAPPERS = new Set(['useCallback', 'memo', 'forwardRef', 'debounce', 'throttle', 'asyncHandler', 'catchAsync', 'observer', 'once', 'memoize']);
const SELF_LANGS = new Set(['python', 'rust', 'ruby', 'swift']);

class Walker {
  constructor(root, lang, source) {
    this.lang = lang;
    this.source = source;
    this.root = root;
    this.classes = [];
    this.functions = [];
    this.imports = [];
    this.reexports = [];
    this.exportAlias = {};
    this.implements = [];
    this.defaultExport = null;
    this.isModule = false;
    this.cls = null;
    this.access = null; // "public:" / "private" sections in C++ and Ruby
    this.top = { name: '(top level)', kind: 'module', line: 1, endLine: root.endPosition.row + 1, params: [], calls: [], locals: new Map(), cls: null };
    this.fn = null;
    this.handlers = HANDLERS[lang];
  }

  run() {
    this.children(this.root);
    const { classes, functions, imports, reexports, exportAlias, defaultExport, isModule, top } = this;
    return { classes, functions, imports, reexports, exportAlias, defaultExport, isModule, top, implements: this.implements };
  }

  children(n) { for (const c of kids(n)) this.visit(c); }

  visit(n) {
    const h = this.handlers[n.type];
    if (h && h(n, this) !== false) return;
    this.generic(n);
  }

  generic(n) {
    if (CALL_TYPES.has(n.type) || NEW_TYPES.has(n.type)) this.call(n);
    this.children(n);
  }

  scope() { return this.fn || this.top; }

  // ---- facts -------------------------------------------------------------

  /** Text between the start of a declaration and its name: where the modifiers live. */
  head(n, nameNode) {
    const end = nameNode ? nameNode.startIndex : n.endIndex;
    return ' ' + n.text.slice(0, Math.max(0, end - n.startIndex)).replace(/\/\*[\s\S]*?\*\/|\/\/.*|@[\w.]+(\([^)]*\))?|\[[^\]]*\]/g, ' ') + ' ';
  }

  mods(n, nameNode, fallback = 'public') {
    const h = this.head(n, nameNode);
    const has = (w) => new RegExp(`\\s${w}\\b`).test(h);
    return {
      visibility: has('private') || has('fileprivate') ? 'private' : has('protected') ? 'protected' : has('internal') ? 'internal' : has('public') ? 'public' : fallback,
      static: has('static'),
      abstract: has('abstract'),
      async: has('async') || has('suspend'),
    };
  }

  doc(n) {
    let at = n;
    while (at.parent && ['export_statement', 'decorated_definition', 'template_declaration', 'type_declaration', 'lexical_declaration', 'variable_declaration'].includes(at.parent.type)) at = at.parent;
    let text = '';
    const body = this.lang === 'python' && f(n, 'body');
    const first = body && kids(body)[0];
    if (first && first.type === 'expression_statement' && kids(first)[0]?.type === 'string') text = kids(first)[0].text.replace(/^[a-zA-Z]*("""|'''|"|')|("""|'''|"|')$/g, '');
    else {
      const parts = [];
      let p = at.previousNamedSibling;
      let row = at.startPosition.row;
      while (p && /comment/.test(p.type) && row - p.endPosition.row <= 1 && parts.length < 30) {
        // A comment sharing its line with code belongs to that code.
        const before = p.previousNamedSibling;
        if (before && before.endPosition.row === p.startPosition.row && !/comment/.test(before.type)) break;
        parts.unshift(p.text);
        row = p.startPosition.row;
        p = before;
      }
      text = parts.join('\n');
    }
    text = text.replace(/<\/?[a-z]+\s*\/?>/gi, ' ').split('\n').map((l) => l.replace(/^\s*(\/\*\*?|\/\/[/!]?|#+|\*(?!\/))?\s?/, '').replace(/\*\/\s*$/, '')).join('\n');
    text = squash(text.split(/\n\s*(?:@\w+|:\w+|Args:|Returns:|Parameters\b)/)[0]).replace(/^[-=*\s]+|[-=*\s]+$/g, '');
    return text.length > 240 ? text.slice(0, 237) + '…' : text;
  }

  class(n, info, body) {
    const c = { name: '(anonymous)', kind: 'class', bases: [], attributes: [], line: line(n), endLine: n.endPosition.row + 1, doc: this.doc(n), outer: this.cls && !this.fn ? this.cls.name : null, ...info };
    this.classes.push(c);
    this.within(c, body);
    return c;
  }

  within(cls, body) {
    const saved = [this.cls, this.fn, this.access];
    [this.cls, this.fn, this.access] = [cls, null, null];
    for (const b of [].concat(body || [])) if (b) this.children(b);
    [this.cls, this.fn, this.access] = saved;
  }

  func(n, info, body) {
    const owner = info.owner !== undefined ? info.owner : this.fn ? null : this.cls && this.cls.name;
    const fn = {
      name: '(anonymous)', kind: owner ? 'method' : 'function', params: [], returns: '', visibility: 'public', static: false, abstract: false, async: false,
      line: line(n), endLine: n.endPosition.row + 1, doc: this.doc(n), calls: [], locals: new Map(), ...info,
      owner, cls: info.owner || (this.cls && this.cls.name) || null, parentFn: this.fn, ownerRef: !!(this.cls && this.cls.ref),
    };
    for (const p of fn.params) if (p.name) fn.locals.set(p.name, p.type ? { type: p.type } : { unknown: true });
    this.functions.push(fn);
    const saved = this.fn;
    this.fn = fn;
    for (const b of [].concat(body || [])) if (b) this.visit(b);
    this.fn = saved;
    return fn;
  }

  attr(a) {
    if (!this.cls || !a.name) return;
    const list = (this.cls.attributes ||= []);
    const old = list.find((x) => x.name === a.name);
    if (old) { if (!old.type) Object.assign(old, { type: a.type || old.type, chain: a.chain || old.chain, fn: a.fn || old.fn }); return; }
    list.push({ type: '', visibility: 'public', static: false, ...a });
  }

  bind(name, value) { if (name && value && !this.scope().locals.has(name)) this.scope().locals.set(name, value); }

  call(n) {
    const chain = this.chain(n);
    const list = kids(n).find((c) => ARG_LISTS.has(c.type)) || f(n, 'arguments') || kid(kid(n, 'call_suffix'), 'value_arguments');
    const args = kids(list).filter((a) => !/comment/.test(a.type));
    if (chain) this.record(chain, n, args.length);
    for (const a of args) this.ref(a);
  }

  record(chain, n, args = null, kind = 'call') {
    this.scope().calls.push({ chain, args, line: line(n), kind, cls: this.cls && this.cls.name });
  }

  /** A function handed over without calling it: onClick={save}, items.map(format). */
  ref(n) {
    while (n && WRAPPERS.has(n.type) && kids(n).length === 1) n = kids(n)[0];
    if (!n || !(NAME_TYPES.has(n.type) || MEMBER_TYPES.has(n.type))) return;
    const chain = this.chain(n);
    if (chain) this.record(chain, n, null, 'ref');
  }

  // ---- expressions -------------------------------------------------------

  /** `this.toy.squeak()` -> [{n:'this'},{n:'toy'},{n:'squeak',call:true}]; null when it is not a path. */
  chain(n, depth = 0) {
    if (!n || depth > 40) return null;
    const t = n.type;
    if (NAME_TYPES.has(t)) {
      const text = n.text;
      if ((text === 'self' && SELF_LANGS.has(this.lang)) || (text === 'cls' && this.lang === 'python') || (text === 'Self' && SELF_LANGS.has(this.lang))) return [{ n: 'this' }];
      if (text === 'this' || text === 'super') return [{ n: text }];
      return text.length < 200 ? lastPartChain(text) : null;
    }
    if (['this', 'this_expression', 'self', 'self_expression'].includes(t)) return [{ n: 'this' }];
    if (['super', 'super_expression', 'base_expression'].includes(t)) return [{ n: 'super' }];
    if (t === 'relative_scope') return [{ n: n.text === 'parent' ? 'super' : 'this' }];
    if (t === 'variable_name') return [{ n: n.text.replace(/^\$/, '') }];
    if (t === 'instance_variable' || t === 'class_variable') return [{ n: 'this' }, { n: n.text.replace(/^@+/, '') }];
    if (GENERIC.has(t)) return this.chain(f(n, 'name') || f(n, 'function') || f(n, 'type') || kids(n)[0], depth + 1);
    if (WRAPPERS.has(t)) return kids(n).length ? this.chain(kids(n)[0], depth + 1) : null;
    if (t === 'as_expression' || t === 'cast_expression') {
      const type = f(n, 'type') || kids(n)[1];
      return type ? [{ n: baseType(type.text), new: true, cast: true }] : null;
    }
    if (MEMBER_TYPES.has(t)) {
      const ks = kids(n);
      const obj = f(n, 'object') || f(n, 'expression') || f(n, 'argument') || f(n, 'value') || f(n, 'operand') || f(n, 'path') || f(n, 'scope') || f(n, 'target') || f(n, 'module') || (ks.length > 1 ? ks[0] : null);
      let prop = f(n, 'property') || f(n, 'attribute') || f(n, 'field') || f(n, 'suffix') || f(n, 'name') || ks[ks.length - 1];
      if (prop && prop.type === 'navigation_suffix') prop = f(prop, 'suffix') || kids(prop)[0];
      if (!prop) return null;
      const left = obj ? this.chain(obj, depth + 1) || [{ n: '?' }] : [];
      const right = this.chain(prop, depth + 1);
      return right ? [...left, ...right] : null;
    }
    if (CALL_TYPES.has(t)) {
      const recv = f(n, 'receiver') || f(n, 'object') || f(n, 'scope');
      const name = f(n, 'method') || f(n, 'name');
      let c;
      if (name) {
        c = this.chain(name, depth + 1);
        if (c && recv) c = [...(this.chain(recv, depth + 1) || [{ n: '?' }]), ...c];
      } else c = this.chain(f(n, 'function') || kids(n)[0], depth + 1);
      if (!c || !c.length) return null;
      return [...c.slice(0, -1), { ...c[c.length - 1], call: true }];
    }
    if (NEW_TYPES.has(t)) {
      const type = f(n, 'constructor') || f(n, 'type') || f(n, 'name') || kids(n)[0];
      if (!type || /^(array|slice|map)_type$|^implicit_length/.test(type.type)) return null;
      const name = type.text === 'Self' ? 'this' : baseType(type.text);
      return name ? [{ n: name, new: true }] : null;
    }
    return null;
  }

  value(n) {
    if (!n) return { unknown: true };
    const chain = this.chain(n);
    return chain ? { chain, fn: this.scope(), cls: this.cls && this.cls.name } : { unknown: true };
  }
}

function lastPartChain(text) {
  const parts = text.replace(/<.*$/s, '').replace(/^[\\$&*]+/, '').split(/::|[.\\]/).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts.map((n) => ({ n })) : null;
}

const UNWRAP = /^(Promise|PromiseLike|Awaited|Readonly|Partial|Required|NonNullable|Ref|RefObject|MutableRefObject|Optional|Option|Box|Arc|Rc|RefCell|Mutex|Result|Task|ValueTask|Lazy|CompletableFuture|Future|Mono|shared_ptr|unique_ptr|weak_ptr|Type|Final|ClassVar|Annotated|Awaitable|Coroutine|type)$/;

/** Main type name inside a type expression: `Promise<Foo | null>` -> `Foo`, `*pkg.Foo` -> `Foo`. */
function baseType(text) {
  let s = squash(text).replace(/^:\s*/, '').replace(/\b(const|mut|dyn|impl|struct|class|enum|readonly|unique|out|ref|params|final|typename|volatile|any)\s+/g, '').replace(/'[a-z]\w*\s*/g, '');
  s = s.replace(/^["']|["']$/g, '').replace(/^[&*?\s\\(]+/, '');
  for (let i = 0; i < 6; i++) {
    const m = /^([\w$.\\:]+)\s*[<[]\s*(.+)[>\]]/s.exec(s);
    if (m && UNWRAP.test(lastPart(m[1]))) s = m[2].replace(/^[&*?\s]+/, '');
    else break;
  }
  const alt = s.split('|').map((x) => x.trim()).find((x) => x && !/^(null|undefined|None|void|false|true)$/.test(x)) || s;
  const id = /^[&*?\s\\]*([\w$]+(?:\s*(?:::|[.\\])\s*[\w$]+)*)/.exec(alt);
  if (!id || /^[^(]*\)?\s*=>/.test(alt)) return '';
  if (/^[\w$.\\:]+\s*\[\s*\]/.test(alt)) return ''; // arrays are not their element
  return lastPart(id[1].replace(/\s/g, ''));
}

// ---- shared helpers ------------------------------------------------------

const typeText = (n) => (n ? squash(n.text).replace(/^:\s*/, '').replace(/^->\s*/, '') : '');
const typed = (name, type, extra) => ({ name: squash(name), type: typeText(type), ...extra });
const isUpper = (s) => /^\p{Lu}/u.test(s);

function fnValue(n) {
  if (!n) return null;
  if (FN_VALUES.has(n.type)) return n;
  if (n.type === 'parenthesized_expression' || n.type === 'as_expression') return fnValue(kids(n)[0]);
  if (n.type === 'call_expression') {
    const name = lastPart((f(n, 'function')?.text || '').replace(/<.*/s, ''));
    if (FN_WRAPPERS.has(name)) return fnValue(kids(f(n, 'arguments'))[0]);
  }
  return null;
}

// ---- JavaScript / TypeScript ---------------------------------------------

function jsParams(n) {
  const p = f(n, 'parameters');
  if (!p) return f(n, 'parameter') ? [typed(f(n, 'parameter').text)] : [];
  return kids(p).filter((c) => !/comment|decorator/.test(c.type)).map((c) => {
    if (c.type === 'required_parameter' || c.type === 'optional_parameter') {
      const pat = f(c, 'pattern') || kids(c)[0];
      return typed(paramName(pat), f(c, 'type'), { optional: c.type === 'optional_parameter' || !!f(c, 'value') });
    }
    if (c.type === 'assignment_pattern') return typed(paramName(f(c, 'left')), null, { optional: true });
    return typed(paramName(c));
  }).filter((p2) => p2.name !== 'this');
}
const paramName = (n) => (n.type === 'object_pattern' ? '{…}' : n.type === 'array_pattern' ? '[…]' : n.text.length > 40 ? n.text.slice(0, 39) + '…' : n.text);

function jsFunc(n, w, name, valueNode, extra = {}) {
  const v = valueNode || n;
  const m = w.mods(n, f(n, 'name') || f(n, 'property') || valueNode);
  const isPrivate = name.startsWith('#');
  const inClass = w.cls && !w.fn;
  return w.func(n, {
    name, params: jsParams(v), returns: typeText(f(v, 'return_type')),
    visibility: isPrivate ? 'private' : inClass ? m.visibility : 'public', static: inClass && m.static, abstract: m.abstract,
    async: /^async\b/.test(v.text) || m.async, isConstructor: name === 'constructor', accessor: /\s(get|set)\s+$/.test(w.head(n, f(n, 'name'))) || undefined, ...extra,
  }, [f(v, 'parameters'), f(v, 'body')]);
}

function jsClass(n, w, kind, name) {
  const bases = [];
  const h = kid(n, 'class_heritage');
  const add = (x) => { const b = baseType(x.text); if (b && !/arguments|type_arguments/.test(x.type)) bases.push({ name: b, text: squash(x.text) }); };
  if (h) {
    const clauses = kids(h).filter((c) => /clause$/.test(c.type));
    if (clauses.length) clauses.forEach((c) => (f(c, 'value') ? add(f(c, 'value')) : kids(c).forEach(add)));
    else kids(h).forEach(add);
  }
  for (const c of kids(n)) if (/^extends_(type_)?clause$/.test(c.type)) kids(c).forEach(add);
  const nm = f(n, 'name');
  w.class(n, { name: nm ? nm.text : name || '(anonymous)', kind, bases, abstract: n.type === 'abstract_class_declaration' }, f(n, 'body'));
}

const strip = (s) => s.replace(/^['"`]|['"`]$/g, '');

function jsVar(n, w) {
  const nameNode = f(n, 'name');
  const value = f(n, 'value');
  if (!nameNode) return false;
  const req = value && requirePath(value);
  if (req) {
    if (nameNode.type === 'identifier') w.imports.push({ local: nameNode.text, name: req.member || '*', source: req.source, cjs: true });
    else for (const p of kids(nameNode)) {
      if (p.type === 'pair_pattern') w.imports.push({ local: f(p, 'value').text, name: f(p, 'key').text, source: req.source });
      else if (/shorthand/.test(p.type)) w.imports.push({ local: p.text, name: p.text, source: req.source });
    }
    return true;
  }
  if (nameNode.type !== 'identifier') {
    for (const p of kids(nameNode)) if (/identifier/.test(p.type)) w.bind(p.text, { unknown: true });
    return false;
  }
  const name = nameNode.text;
  const fv = fnValue(value);
  if (fv) { jsFunc(n, w, name, fv, { visibility: 'public', static: false }); return true; }
  if (value && (value.type === 'class' || value.type === 'class_expression')) { jsClass(value, w, 'class', name); return true; }
  const obj = value && (value.type === 'object' ? value : /^(as|satisfies)_expression$/.test(value.type) && kids(value)[0]?.type === 'object' ? kids(value)[0] : null);
  if (obj && !w.fn && kids(obj).some((c) => c.type === 'method_definition' || (c.type === 'pair' && fnValue(f(c, 'value'))))) {
    w.class(n, { name, kind: 'object' }, obj);
    return true;
  }
  const type = f(n, 'type');
  w.bind(name, type && baseType(type.text) ? { type: typeText(type) } : w.value(value));
  return false;
}

function requirePath(n) {
  let member = null;
  if (n.type === 'member_expression') { member = f(n, 'property')?.text; n = f(n, 'object'); }
  if (n.type === 'await_expression') n = kids(n)[0];
  if (n?.type !== 'call_expression') return null;
  const fn = f(n, 'function');
  const arg = kids(f(n, 'arguments'))[0];
  return fn && /^(require|import)$/.test(fn.text) && arg?.type === 'string' ? { source: strip(arg.text), member } : null;
}

const js = {
  class_declaration: (n, w) => jsClass(n, w, 'class'),
  abstract_class_declaration: (n, w) => jsClass(n, w, 'class'),
  class: (n, w) => jsClass(n, w, 'class'),
  interface_declaration: (n, w) => jsClass(n, w, 'interface'),
  enum_declaration(n, w) {
    const attributes = kids(f(n, 'body')).filter((c) => !/comment/.test(c.type)).map((c) => ({ name: (f(c, 'name') || c).text, type: '', visibility: 'public', literal: true }));
    w.class(n, { name: f(n, 'name').text, kind: 'enum', attributes }, null);
  },
  type_alias_declaration(n, w) {
    const v = f(n, 'value');
    if (v?.type === 'object_type') w.class(n, { name: f(n, 'name').text, kind: 'type' }, v);
  },
  property_signature(n, w) {
    if (w.cls && !w.fn && ['interface_body', 'object_type'].includes(n.parent.type)) w.attr(typed(f(n, 'name').text, f(n, 'type')));
  },
  method_signature: (n, w) => { jsFunc(n, w, f(n, 'name').text, null, { abstract: true }); },
  abstract_method_signature: (n, w) => { jsFunc(n, w, f(n, 'name').text, null, { abstract: true }); },
  function_signature() {},
  function_declaration: (n, w) => { jsFunc(n, w, f(n, 'name')?.text || 'default'); },
  generator_function_declaration: (n, w) => { jsFunc(n, w, f(n, 'name')?.text || 'default'); },
  method_definition(n, w) {
    const name = f(n, 'name').text;
    const fn = jsFunc(n, w, name);
    if (name === 'constructor') for (const p of kids(f(n, 'parameters'))) {
      if (!kid(p, 'accessibility_modifier') && !/^\s*readonly\b/.test(p.text)) continue;
      const pat = f(p, 'pattern');
      if (pat) w.attr({ ...typed(pat.text, f(p, 'type')), visibility: w.mods(p, pat).visibility });
    }
    return !!fn;
  },
  public_field_definition: jsField,
  field_definition: jsField,
  variable_declarator: jsVar,
  pair(n, w) {
    const fv = fnValue(f(n, 'value'));
    if (fv && !w.fn) { jsFunc(n, w, strip(f(n, 'key').text), fv); return true; }
    if (w.fn) w.ref(f(n, 'value'));
    return false;
  },
  assignment_expression(n, w) {
    const left = f(n, 'left');
    const right = f(n, 'right');
    const text = left.text;
    if (/^module\.exports$/.test(text)) {
      w.isModule = true;
      if (right.type === 'identifier') w.defaultExport = right.text;
      const req = requirePath(right);
      if (req) w.reexports.push({ name: '*', local: '*', source: req.source });
      const fv = fnValue(right);
      if (fv) { w.defaultExport = f(fv, 'name')?.text || 'default'; jsFunc(n, w, w.defaultExport, fv); return true; }
      if (right.type === 'class') { w.defaultExport = f(right, 'name')?.text || 'default'; jsClass(right, w, 'class', 'default'); return true; }
      for (const p of right.type === 'object' ? kids(right) : []) if (p.type === 'pair' && f(p, 'value').type === 'identifier') w.exportAlias[f(p, 'key').text] = f(p, 'value').text;
      return false;
    }
    if (/^(module\.)?exports\./.test(text)) {
      w.isModule = true;
      if (right.type === 'identifier') w.exportAlias[lastPart(text)] = right.text;
    }
    const fv = fnValue(right);
    if (fv && /^[\w$.#]+$/.test(text)) {
      const plain = { visibility: 'public', static: false };
      const proto = /([\w$]+)\.prototype\.([\w$]+)$/.exec(text);
      const ofClass = proto || (/^this\./.test(text) && w.cls && w.fn);
      if (ofClass) {
        const saved = [w.cls, w.fn];
        w.fn = null;
        if (proto) w.cls = { name: proto[1], ref: true };
        jsFunc(n, w, lastPart(text), fv, plain);
        [w.cls, w.fn] = saved;
      } else jsFunc(n, w, lastPart(text), fv, { ...plain, path: text.includes('.') ? text.replace(/^(window|globalThis|self)\./, '') : undefined });
      return true;
    }
    const protoObj = /([\w$]+)\.prototype$/.exec(text);
    if (protoObj && right.type === 'object') { w.within({ name: protoObj[1], ref: true }, right); return true; }
    if (/^this\.[\w$#]+$/.test(text) && w.cls && w.cls.kind === 'class') w.attr({ name: lastPart(text), visibility: /#|\._/.test(text) ? 'private' : 'public', ...w.value(right) });
    return false;
  },
  export_statement(n, w) {
    w.isModule = true;
    const src = f(n, 'source');
    const clause = kid(n, 'export_clause');
    if (src) {
      if (!clause) w.reexports.push({ name: '*', local: '*', source: strip(src.text) });
      else for (const s of kids(clause)) w.reexports.push({ name: f(s, 'name').text, local: (f(s, 'alias') || f(s, 'name')).text, source: strip(src.text) });
      return true;
    }
    for (const s of kids(clause)) if (f(s, 'alias')) {
      if (f(s, 'alias').text === 'default') w.defaultExport = f(s, 'name').text;
      else w.exportAlias[f(s, 'alias').text] = f(s, 'name').text;
    }
    if (/^export\s+default\b/.test(n.text)) {
      const v = f(n, 'value') || f(n, 'declaration');
      const fv = fnValue(v);
      if (v?.type === 'identifier') w.defaultExport = v.text;
      else w.defaultExport = f(v, 'name')?.text || 'default';
      if (fv) { jsFunc(n, w, w.defaultExport, fv); return true; }
      if (v?.type === 'class') { jsClass(v, w, 'class', 'default'); return true; }
      if (v?.type === 'call_expression') { const a = kids(f(v, 'arguments')).find((x) => x.type === 'identifier'); if (a) w.defaultExport = a.text; }
    }
    return false;
  },
  import_statement(n, w) {
    w.isModule = true;
    const src = f(n, 'source');
    const source = src ? strip(src.text) : '';
    for (const c of kids(kid(n, 'import_clause'))) {
      if (c.type === 'identifier') w.imports.push({ local: c.text, name: 'default', source });
      else if (c.type === 'namespace_import') w.imports.push({ local: kids(c)[0].text, name: '*', source });
      else for (const s of kids(c)) w.imports.push({ local: (f(s, 'alias') || f(s, 'name')).text, name: f(s, 'name').text, source });
    }
    return true;
  },
  jsx_self_closing_element: jsx,
  jsx_opening_element: jsx,
  jsx_expression(n, w) { if (kids(n)[0]) w.ref(kids(n)[0]); return false; },
};
function jsx(n, w) {
  const name = f(n, 'name');
  if (name && /^[A-Z]|\./.test(name.text)) { const c = w.chain(name); if (c) { c[c.length - 1].call = true; w.record(c, n); } }
  return false;
}
function jsField(n, w) {
  const nameNode = f(n, 'name') || f(n, 'property');
  if (!nameNode) return false;
  const name = nameNode.text;
  const fv = fnValue(f(n, 'value'));
  if (fv && !w.fn) { jsFunc(n, w, name, fv); return true; }
  const m = w.mods(n, nameNode);
  w.attr({ ...typed(name, f(n, 'type')), visibility: name.startsWith('#') ? 'private' : m.visibility, static: m.static, ...(f(n, 'type') ? {} : w.value(f(n, 'value'))) });
  return false;
}

// ---- Python ---------------------------------------------------------------

const pyVis = (s) => (/^__.*__$/.test(s) ? 'public' : s.startsWith('__') ? 'private' : s.startsWith('_') ? 'protected' : 'public');
const python = {
  class_definition(n, w) {
    const bases = kids(f(n, 'superclasses')).filter((b) => b.type !== 'keyword_argument').map((b) => ({ name: baseType(b.text), text: squash(b.text) })).filter((b) => b.name && b.name !== 'object');
    const kind = bases.some((b) => b.name === 'Protocol') ? 'interface' : bases.some((b) => /^(Int|Str)?Enum$/.test(b.name)) ? 'enum' : 'class';
    w.class(n, { name: f(n, 'name').text, kind, bases, abstract: bases.some((b) => b.name === 'ABC') }, f(n, 'body'));
  },
  decorated_definition(n, w) {
    for (const d of kids(n)) if (d.type === 'decorator') { const e = kids(d)[0]; if (e && CALL_TYPES.has(e.type)) w.visit(e); else if (e) w.ref(e); }
    w.decorators = kids(n).filter((d) => d.type === 'decorator').map((d) => d.text).join(' ');
    w.visit(f(n, 'definition'));
  },
  function_definition(n, w) {
    const deco = w.decorators || '';
    w.decorators = '';
    const name = f(n, 'name').text;
    const isMethod = w.cls && !w.fn;
    const params = kids(f(n, 'parameters')).filter((p) => !/comment|separator/.test(p.type)).map((p) => {
      if (p.type === 'typed_parameter') return typed(kids(p)[0].text, f(p, 'type'));
      if (/default_parameter$/.test(p.type)) return typed(f(p, 'name').text, f(p, 'type'), { optional: true });
      return typed(p.text);
    });
    if (isMethod && !/@staticmethod/.test(deco)) params.shift();
    w.func(n, { name, params, returns: typeText(f(n, 'return_type')), visibility: pyVis(name), static: /@(static|class)method/.test(deco), abstract: /abstractmethod/.test(deco), async: /^async\b/.test(n.text), isConstructor: isMethod && name === '__init__' }, f(n, 'body'));
  },
  assignment(n, w) {
    const left = f(n, 'left');
    const right = f(n, 'right');
    const type = f(n, 'type');
    if (left.type === 'identifier') {
      if (w.cls && !w.fn) w.attr({ name: left.text, visibility: pyVis(left.text), literal: w.cls.kind === 'enum' || undefined, ...(type ? { type: typeText(type) } : w.value(right)) });
      else if (right?.type === 'lambda') { w.func(n, { name: left.text, params: kids(f(right, 'parameters')).map((p) => typed(p.text)), visibility: pyVis(left.text) }, f(right, 'body')); return true; } else w.bind(left.text, type ? { type: typeText(type) } : w.value(right));
    } else if (left.type === 'attribute' && f(left, 'object').text === 'self' && w.cls && w.fn) {
      const name = f(left, 'attribute').text;
      w.attr({ name, visibility: pyVis(name), ...(type ? { type: typeText(type) } : w.value(right)) });
    } else if (/list$|tuple/.test(left.type)) for (const c of kids(left)) if (c.type === 'identifier') w.bind(c.text, { unknown: true });
    return false;
  },
  as_pattern(n, w) {
    const alias = f(n, 'alias') || kid(n, 'as_pattern_target');
    if (alias) w.bind(alias.text, w.value(kids(n)[0]));
    return false;
  },
  for_statement(n, w) { const l = f(n, 'left'); if (l?.type === 'identifier') w.bind(l.text, { unknown: true }); return false; },
  import_statement(n, w) {
    for (const c of kids(n)) {
      const name = (f(c, 'name') || c).text;
      const alias = f(c, 'alias');
      w.imports.push({ local: alias ? alias.text : name, name: '*', source: name });
    }
  },
  import_from_statement(n, w) {
    const mod = f(n, 'module_name');
    if (kid(n, 'wildcard_import')) w.imports.push({ local: '*', name: '*', source: mod.text, star: true });
    for (const c of kids(n)) {
      if (c.startIndex === mod.startIndex || !['dotted_name', 'aliased_import'].includes(c.type)) continue;
      const name = (f(c, 'name') || c).text;
      w.imports.push({ local: (f(c, 'alias') || f(c, 'name') || c).text, name, source: mod.text });
    }
  },
};

// ---- Java -------------------------------------------------------------------

const typeList = (n) => kids(n).flatMap((c) => (c.type === 'type_list' ? kids(c) : [c])).map((c) => ({ name: baseType(c.text), text: squash(c.text) })).filter((b) => b.name);
const nameTypeParams = (list) => kids(list).filter((p) => !/comment|receiver/.test(p.type)).map((p) => {
  const nm = f(p, 'name') || f(kid(p, 'variable_declarator'), 'name');
  return typed(nm ? nm.text.replace(/^\$/, '') : p.text, f(p, 'type') || kids(p).find((c) => /type/.test(c.type)), { optional: !!f(p, 'default_value') });
});

function javaClass(kind) {
  return (n, w) => {
    const nm = f(n, 'name');
    const bases = [...typeList(f(n, 'superclass')), ...typeList(f(n, 'interfaces')), ...typeList(kid(n, 'extends_interfaces'))];
    const attributes = kind === 'record' ? nameTypeParams(f(n, 'parameters')).map((p) => ({ ...p, visibility: 'private' })) : [];
    w.class(n, { name: nm.text, kind, bases, attributes, abstract: w.mods(n, nm).abstract }, f(n, 'body'));
  };
}
function javaMethod(n, w) {
  const nm = f(n, 'name');
  const inInterface = w.cls?.kind === 'interface';
  const m = w.mods(n, nm, inInterface ? 'public' : 'package');
  w.func(n, { name: nm.text, params: nameTypeParams(f(n, 'parameters')), returns: typeText(f(n, 'type')), ...m, abstract: m.abstract || (inInterface && !f(n, 'body')), isConstructor: /constructor/.test(n.type) }, f(n, 'body'));
}
const java = {
  class_declaration: javaClass('class'), interface_declaration: javaClass('interface'), enum_declaration: javaClass('enum'), record_declaration: javaClass('record'),
  enum_constant(n, w) { w.attr({ name: f(n, 'name').text, literal: true }); return false; },
  method_declaration: javaMethod, constructor_declaration: javaMethod, compact_constructor_declaration: javaMethod,
  field_declaration(n, w) {
    for (const d of kids(n).filter((c) => c.type === 'variable_declarator')) w.attr({ ...typed(f(d, 'name').text, f(n, 'type')), ...pickMods(w.mods(n, f(n, 'type'), 'package')) });
    return false;
  },
  local_variable_declaration: typedLocals,
  enhanced_for_statement(n, w) { if (f(n, 'name')) w.bind(f(n, 'name').text, { type: typeText(f(n, 'type')) }); return false; },
  explicit_constructor_invocation: superCall,
  import_declaration(n, w) { const s = n.text.replace(/^import\s+(static\s+)?|;\s*$/g, '').trim(); w.imports.push({ local: lastPart(s), name: lastPart(s), source: s }); },
  method_reference(n, w) { const ks = kids(n); if (ks.length > 1) { const a = w.chain(ks[0]); if (a) w.record([...a, { n: ks[1].text }], n, null, 'ref'); } return false; },
};
function superCall(n, w) {
  const head = /^\s*:?\s*(super|base|this)\b/.exec(n.text)?.[1];
  if (head && head !== 'this') w.record([{ n: 'super', call: true }], n, kids(f(n, 'arguments') || kid(n, 'argument_list')).length);
  return false;
}
const pickMods = (m) => ({ visibility: m.visibility, static: m.static });
function typedLocals(n, w) {
  const t = f(n, 'type');
  for (const d of kids(n).filter((c) => c.type === 'variable_declarator')) {
    const nm = f(d, 'name') || kids(d)[0];
    const v = f(d, 'value') || kid(d, 'equals_value_clause') || kids(d)[1];
    w.bind(nm.text, !t || t.text === 'var' ? w.value(v) : { type: typeText(t) });
  }
  return false;
}

// ---- C# ---------------------------------------------------------------------

function csClass(kind) {
  return (n, w) => {
    const nm = f(n, 'name');
    const bases = typeList(f(n, 'bases') || kid(n, 'base_list')).filter((b) => !b.text.startsWith('('));
    const attributes = kind === 'record' ? nameTypeParams(f(n, 'parameters')).map((p) => ({ ...p, visibility: 'public' })) : [];
    w.class(n, { name: nm.text, kind, bases, attributes, abstract: w.mods(n, nm).abstract }, f(n, 'body'));
  };
}
const csDefault = (w) => (w.cls?.kind === 'interface' ? 'public' : 'private');
function csMethod(n, w) {
  const nm = f(n, 'name');
  const m = w.mods(n, nm, csDefault(w));
  const body = f(n, 'body');
  w.func(n, { name: nm.text, params: nameTypeParams(f(n, 'parameters')), returns: typeText(f(n, 'type')), ...m, abstract: m.abstract || (w.cls?.kind === 'interface' && !body), isConstructor: /constructor/.test(n.type) }, [kid(n, 'constructor_initializer'), body]);
}
const c_sharp = {
  class_declaration: csClass('class'), interface_declaration: csClass('interface'), struct_declaration: csClass('struct'), record_declaration: csClass('record'), record_struct_declaration: csClass('record'), enum_declaration: csClass('enum'),
  enum_member_declaration(n, w) { w.attr({ name: f(n, 'name').text, literal: true }); },
  method_declaration: csMethod, constructor_declaration: csMethod, local_function_statement: csMethod,
  property_declaration(n, w) { const nm = f(n, 'name'); w.attr({ ...typed(nm.text, f(n, 'type')), ...pickMods(w.mods(n, nm, csDefault(w))) }); return false; },
  field_declaration(n, w) {
    const v = kid(n, 'variable_declaration');
    for (const d of kids(v).filter((c) => c.type === 'variable_declarator')) w.attr({ ...typed((f(d, 'name') || kids(d)[0]).text, f(v, 'type')), ...pickMods(w.mods(n, f(v, 'type'), 'private')) });
    return false;
  },
  variable_declaration: (n, w) => typedLocals(n, w),
  foreach_statement(n, w) { const l = f(n, 'left'); const t = f(n, 'type'); if (l) w.bind(l.text, t && t.text !== 'var' ? { type: t.text } : { unknown: true }); return false; },
  constructor_initializer: superCall,
  using_directive() {},
  attribute_list() {},
  conditional_access_expression(n, w) { // a?.B()
    const [a, b] = kids(n);
    const inv = b?.type === 'invocation_expression' ? f(b, 'function') : null;
    if (inv && inv.type === 'member_binding_expression') {
      const left = w.chain(a) || [{ n: '?' }];
      w.record([...left, { n: (f(inv, 'name') || kids(inv)[0]).text, call: true }], n, kids(f(b, 'arguments')).length);
    }
    w.visit(a);
    if (b) w.children(b);
  },
};

// ---- C / C++ -------------------------------------------------------------------

function declName(d) {
  let ptr = false;
  while (d && !['identifier', 'field_identifier', 'type_identifier', 'qualified_identifier', 'destructor_name', 'operator_name', 'function_declarator', 'template_function', 'operator_cast'].includes(d.type)) {
    if (/pointer|reference|array/.test(d.type)) ptr = true;
    d = f(d, 'declarator') || kids(d).filter((c) => !/qualifier|attribute/.test(c.type))[0];
  }
  return { node: d, ptr };
}
function cParams(fd) {
  return kids(f(fd, 'parameters')).filter((p) => /parameter/.test(p.type)).map((p) => {
    const d = declName(f(p, 'declarator')).node;
    const type = f(p, 'type');
    if (!d) return type?.text === 'void' && !f(p, 'declarator') ? null : { name: '', type: squash(p.text) };
    return { name: d.text, type: squash(p.text.slice(0, d.startIndex - p.startIndex)), optional: !!f(p, 'default_value') };
  }).filter(Boolean);
}
const cVis = (n, w) => (w.cls ? w.access || (w.cls.kind === 'class' ? 'private' : 'public') : /^\s*static\b/.test(n.text) ? 'private' : 'public');

function cFunc(n, w, fd, body, extra) {
  const nm = declName(f(fd, 'declarator')).node;
  if (!nm) return false;
  let name = nm.text.replace(/\s+/g, ' ');
  let owner;
  if (nm.type === 'qualified_identifier') {
    const parts = name.replace(/<[^<>]*>/g, '').split('::').map((s) => s.trim());
    name = parts.pop();
    owner = parts.pop();
  }
  const t = f(n, 'type');
  const head = w.head(n, fd);
  const cname = owner || (w.cls && !w.fn && w.cls.name);
  const info = { name, params: cParams(fd), returns: t ? squash(n.text.slice(t.startIndex - n.startIndex, nm.startIndex - n.startIndex)) : '', visibility: cVis(n, w), static: !!(owner || w.cls) && /\sstatic\s/.test(head), isConstructor: name === cname, ...extra };
  if (owner) { info.owner = owner; info.outOfLine = true; }
  w.func(n, info, body);
  return true;
}
function cClass(kind) {
  return (n, w, nameOverride) => {
    const body = f(n, 'body');
    if (!body) return true;
    const nm = f(n, 'name');
    const name = nm ? baseType(nm.text) || nm.text : nameOverride;
    if (!name || typeof name !== 'string') { return false; }
    const b = kid(n, 'base_class_clause');
    const bases = kids(b).filter((c) => !/access|virtual/.test(c.type)).map((c) => ({ name: baseType(c.text), text: squash(c.text) })).filter((x) => x.name);
    w.class(n, { name, kind, bases }, body);
    return true;
  };
}
const cEnum = (n, w, nameOverride) => {
  const nm = f(n, 'name');
  const name = nm ? nm.text : nameOverride;
  if (!f(n, 'body') || typeof name !== 'string') return true;
  w.class(n, { name, kind: 'enum', attributes: kids(f(n, 'body')).filter((c) => c.type === 'enumerator').map((c) => ({ name: f(c, 'name').text, literal: true, type: '', visibility: 'public' })) }, null);
  return true;
};
const c = {
  struct_specifier: cClass('struct'), union_specifier: cClass('union'), class_specifier: cClass('class'), enum_specifier: cEnum,
  type_definition(n, w) {
    const t = f(n, 'type');
    const alias = f(n, 'declarator')?.text;
    if (/^(struct|union|class)_specifier$/.test(t.type) && !f(t, 'name')) return cClass(t.type.split('_')[0])(t, w, alias);
    if (t.type === 'enum_specifier' && !f(t, 'name')) return cEnum(t, w, alias);
    return false;
  },
  access_specifier(n, w) { w.access = n.text.replace(':', '').trim(); },
  function_definition(n, w) {
    const { node } = declName(f(n, 'declarator'));
    if (node?.type !== 'function_declarator') return false;
    return cFunc(n, w, node, [kid(n, 'field_initializer_list'), f(n, 'body')], { });
  },
  field_declaration(n, w) {
    const ds = kids(n).filter((x) => /declarator$|^field_identifier$/.test(x.type));
    for (const d of ds) {
      const { node, ptr } = declName(d);
      if (node?.type === 'function_declarator' && w.cls) cFunc(n, w, node, null, { abstract: /=\s*0\s*;?\s*$/.test(n.text), declaration: true });
      else if (node) w.attr({ name: node.text, type: squash(n.text.slice(0, ds[0].startIndex - n.startIndex)).replace(/^(static|mutable)\s+/, '') + (ptr ? '*' : ''), visibility: cVis(n, w), static: /^static\b/.test(n.text) });
    }
    const t = f(n, 'type');
    if (t && f(t, 'body')) w.visit(t);
  },
  declaration(n, w) {
    const t = f(n, 'type');
    for (const d of kids(n).filter((x) => /declarator$|^identifier$/.test(x.type))) {
      const { node, ptr } = declName(d);
      if (!node) continue;
      if (node.type === 'function_declarator') {
        if (w.cls && !w.fn) { cFunc(n, w, node, null, { declaration: true }); continue; }
        if (!w.fn) continue; // a prototype; the definition is what counts
        const nm = declName(f(node, 'declarator')).node; // `Dog d(toy);` parses like a prototype
        if (nm && t) { w.bind(nm.text, { type: t.text }); if (w.lang === 'cpp') w.record([{ n: baseType(t.text), new: true }], n); }
        continue;
      }
      const value = d.type === 'init_declarator' ? f(d, 'value') : null;
      if (t && !/auto/.test(t.text)) {
        w.bind(node.text, { type: t.text });
        if (w.lang === 'cpp' && w.fn && !ptr && (!value || /list$/.test(value.type))) w.record([{ n: baseType(t.text), new: true }], n);
      } else w.bind(node.text, w.value(value));
      if (fnLike(value)) { w.func(d, { name: node.text, params: cParams(f(value, 'declarator')), visibility: 'public' }, f(value, 'body')); return true; }
    }
    return false;
  },
  preproc_include(n, w) { const p = f(n, 'path'); if (p?.type === 'string_literal') w.imports.push({ local: '', name: '*', source: strip(p.text), include: true }); },
};
const fnLike = (n) => n && n.type === 'lambda_expression' && f(n, 'body');

// ---- Go ---------------------------------------------------------------------------

const goVis = (s) => (isUpper(s) ? 'public' : 'package');
const goParams = (list) => kids(list).flatMap((p) => {
  const t = f(p, 'type');
  const names = kids(p).filter((x) => x.type === 'identifier' && x.startIndex !== t?.startIndex);
  return names.length ? names.map((x) => typed((p.type.startsWith('variadic') ? '...' : '') + x.text, t)) : [typed('', t)];
});
function goFunc(n, w, extra) {
  const name = f(n, 'name').text;
  return w.func(n, { name, params: goParams(f(n, 'parameters')), returns: typeText(f(n, 'result')), visibility: goVis(name), ...extra }, f(n, 'body'));
}
const goMethodSpec = (n, w) => { goFunc(n, w, { abstract: true }); };
const go = {
  type_spec(n, w) {
    const t = f(n, 'type');
    const name = f(n, 'name').text;
    const visibility = goVis(name);
    if (t.type === 'struct_type') w.class(n, { name, kind: 'struct', visibility }, kid(t, 'field_declaration_list'));
    else if (t.type === 'interface_type') w.class(n, { name, kind: 'interface', visibility, bases: kids(t).filter((x) => /constraint_elem|type_elem|type_identifier/.test(x.type)).map((x) => ({ name: baseType(x.text), text: x.text })).filter((b) => b.name) }, t);
    else w.class(n, { name, kind: 'type', visibility, doc: w.doc(n), aliasOf: typeText(t), onlyIfUsed: true }, null);
  },
  field_declaration(n, w) {
    const t = f(n, 'type');
    const names = kids(n).filter((x) => x.type === 'field_identifier');
    if (!names.length && t) { const b = baseType(t.text); w.cls.bases.push({ name: b, text: squash(t.text) }); w.attr({ name: b, type: typeText(t), visibility: goVis(b), embedded: true }); }
    for (const x of names) w.attr({ ...typed(x.text, t), visibility: goVis(x.text) });
  },
  method_spec: goMethodSpec, method_elem: goMethodSpec,
  function_declaration: (n, w) => { goFunc(n, w); },
  method_declaration(n, w) {
    const r = goParams(f(n, 'receiver'))[0];
    const owner = baseType(r.type);
    const saved = w.cls;
    w.cls = { name: owner, ref: true };
    const list = goParams(f(n, 'parameters'));
    const name = f(n, 'name').text;
    const body = f(n, 'body');
    w.func(n, { name, params: list, returns: typeText(f(n, 'result')), visibility: goVis(name), receiver: r.name }, body);
    w.functions[w.functions.length - 1].locals.set(r.name, { type: owner });
    w.cls = saved;
  },
  short_var_declaration(n, w) {
    const l = kids(f(n, 'left'));
    const r = kids(f(n, 'right'));
    if (l.length === 1 && r[0]?.type === 'func_literal') { w.func(n, { name: l[0].text, params: goParams(f(r[0], 'parameters')), returns: typeText(f(r[0], 'result')), visibility: 'package' }, f(r[0], 'body')); return true; }
    l.forEach((x, i) => w.bind(x.text, r.length === l.length ? w.value(r[i]) : i === 0 ? w.value(r[0]) : { unknown: true }));
    return false;
  },
  var_spec(n, w) {
    const t = f(n, 'type');
    for (const x of kids(n).filter((y) => y.type === 'identifier')) w.bind(x.text, t ? { type: t.text } : w.value(f(n, 'value')));
    return false;
  },
  import_spec(n, w) { const s = strip(f(n, 'path').text); w.imports.push({ local: f(n, 'name')?.text || s.replace(/\/v\d+$/, '').split('/').pop(), name: '*', source: s }); },
};

// ---- Rust --------------------------------------------------------------------------

function rsFunc(n, w) {
  const nm = f(n, 'name');
  const ps = kids(f(n, 'parameters'));
  const inTrait = w.cls && w.cls.kind === 'interface';
  const pub = /^\s*pub\b/.test(n.text) || inTrait || (w.cls && w.cls.trait);
  w.func(n, {
    name: nm.text, params: ps.filter((p) => p.type === 'parameter').map((p) => typed(f(p, 'pattern').text.replace(/^mut\s+/, ''), f(p, 'type'))), returns: typeText(f(n, 'return_type')),
    visibility: pub ? 'public' : 'private', static: !!w.cls && !w.fn && !ps.some((p) => p.type === 'self_parameter'), async: /\basync\b/.test(w.head(n, nm)), abstract: n.type === 'function_signature_item', isConstructor: !!w.cls && nm.text === 'new',
  }, f(n, 'body'));
}
const rsClass = (kind) => (n, w) => { w.class(n, { name: f(n, 'name').text, kind, bases: kids(f(n, 'bounds')).map((b) => ({ name: baseType(b.text), text: b.text })).filter((b) => b.name) }, f(n, 'body')); };
const rust = {
  struct_item: rsClass('struct'), enum_item: rsClass('enum'), trait_item: rsClass('interface'), union_item: rsClass('union'),
  field_declaration(n, w) { w.attr({ ...typed(f(n, 'name').text, f(n, 'type')), visibility: /^pub\b/.test(n.text) ? 'public' : 'private' }); },
  enum_variant(n, w) { w.attr({ name: f(n, 'name').text + (f(n, 'body')?.type === 'ordered_field_declaration_list' ? squash(f(n, 'body').text) : ''), literal: true }); },
  impl_item(n, w) {
    const name = baseType(f(n, 'type').text);
    const trait = f(n, 'trait');
    if (trait) w.implements.push({ cls: name, base: baseType(trait.text), text: squash(trait.text) });
    w.within({ name, ref: true, trait: !!trait }, f(n, 'body'));
  },
  function_item: rsFunc, function_signature_item: rsFunc,
  let_declaration(n, w) {
    const p = f(n, 'pattern');
    const t = f(n, 'type');
    const v = f(n, 'value');
    const name = p.text.replace(/^mut\s+/, '');
    if (v?.type === 'closure_expression' && /^\w+$/.test(name)) { w.func(n, { name, params: kids(f(v, 'parameters')).map((x) => typed((f(x, 'pattern') || x).text, f(x, 'type'))), visibility: 'private' }, f(v, 'body')); return true; }
    if (/^\w+$/.test(name)) w.bind(name, t ? { type: t.text } : w.value(v));
    return false;
  },
  use_declaration(n, w) {
    const expand = (s) => {
      const m = /^(.*?)\{(.*)\}$/s.exec(s.trim());
      if (!m) return [s.trim()];
      const parts = []; let d = 0; let cur = '';
      for (const ch of m[2]) { if (ch === '{') d++; if (ch === '}') d--; if (ch === ',' && !d) { parts.push(cur); cur = ''; } else cur += ch; }
      return [...parts, cur].filter((x) => x.trim()).flatMap((x) => expand(m[1] + x.trim()));
    };
    for (const u of expand(f(n, 'argument').text)) {
      const [p, as] = u.split(/\s+as\s+/);
      const name = lastPart(p) === 'self' ? lastPart(p.replace(/::self$/, '')) : lastPart(p);
      w.imports.push({ local: as || name, name, source: p, star: name === '*' });
    }
  },
  mod_item: (n, w) => { w.children(f(n, 'body')); },
  token_tree(n, w) { // macro bodies are raw tokens, so look for `name (` by hand
    const ts = n.children;
    ts.forEach((t, i) => {
      if (!/^(identifier|self)$/.test(t.type) || ts[i + 1]?.type !== 'token_tree' || !ts[i + 1].text.startsWith('(')) return;
      const chain = [{ n: t.text, call: true }];
      for (let j = i - 1; j > 0 && /^(\.|::)$/.test(ts[j].text); j -= 2) {
        const p = ts[j - 1];
        if (!/^(identifier|self)$/.test(p.type)) { chain.unshift({ n: '?' }); break; }
        chain.unshift({ n: /^self$/i.test(p.text) ? 'this' : p.text });
      }
      w.record(chain, t);
    });
    return false;
  },
};

// ---- PHP -----------------------------------------------------------------------------

const phpClass = (kind) => (n, w) => {
  const nm = f(n, 'name');
  const bases = kids(n).filter((x) => /^(base_clause|class_interface_clause)$/.test(x.type)).flatMap(typeList);
  w.class(n, { name: nm.text, kind, bases, abstract: w.mods(n, nm).abstract }, f(n, 'body'));
};
function phpFunc(n, w) {
  const nm = f(n, 'name');
  const m = w.mods(n, nm);
  if (nm.text === '__construct') for (const p of kids(f(n, 'parameters'))) if (p.type === 'property_promotion_parameter') w.attr({ ...typed(f(p, 'name').text.replace('$', ''), f(p, 'type')), visibility: w.mods(p, f(p, 'type') || f(p, 'name')).visibility });
  w.func(n, { name: nm.text, params: nameTypeParams(f(n, 'parameters')), returns: typeText(f(n, 'return_type')), ...m, abstract: m.abstract || w.cls?.kind === 'interface', isConstructor: nm.text === '__construct' }, f(n, 'body'));
}
const php = {
  class_declaration: phpClass('class'), interface_declaration: phpClass('interface'), trait_declaration: phpClass('trait'), enum_declaration: phpClass('enum'),
  method_declaration: phpFunc, function_definition: phpFunc,
  enum_case(n, w) { w.attr({ name: (f(n, 'name') || kids(n)[0]).text, literal: true }); },
  use_declaration(n, w) { if (w.cls) for (const x of kids(n)) if (/name/.test(x.type)) w.cls.bases.push({ name: lastPart(x.text), text: x.text }); },
  property_declaration(n, w) {
    for (const p of kids(n).filter((x) => x.type === 'property_element')) w.attr({ ...typed(kids(p)[0].text.replace('$', ''), f(n, 'type')), ...pickMods(w.mods(n, p)) });
    return false;
  },
  assignment_expression(n, w) {
    const l = f(n, 'left');
    const r = f(n, 'right');
    if (l.type === 'variable_name') {
      if (/^(anonymous_function|arrow_function)/.test(r.type)) { w.func(n, { name: l.text.slice(1), params: nameTypeParams(f(r, 'parameters')) }, f(r, 'body')); return true; }
      w.bind(l.text.slice(1), w.value(r));
    } else if (/^\$this->\w+$/.test(l.text)) w.attr({ name: l.text.slice(7), visibility: 'public', ...w.value(r) });
    return false;
  },
  namespace_use_declaration(n, w) { for (const x of kids(n)) if (x.type === 'namespace_use_clause') { const [s, as] = x.text.split(/\s+as\s+/); w.imports.push({ local: as || lastPart(s), name: lastPart(s), source: s }); } },
};

// ---- Ruby -------------------------------------------------------------------------------

const RB_KEYWORDS = new Set(['raise', 'puts', 'print', 'p', 'nil', 'lambda', 'proc', 'loop', 'format', 'require', 'require_relative', 'private', 'public', 'protected']);
function rbFunc(n, w) {
  const single = n.type === 'singleton_method';
  const params = kids(f(n, 'parameters')).map((p) => typed((f(p, 'name') || p).text, null, { optional: p.type === 'optional_parameter' }));
  const name = f(n, 'name').text;
  w.func(n, { name, params, visibility: (w.cls && !single && w.access) || 'public', static: single || !!w.singleton, isConstructor: name === 'initialize' }, f(n, 'body') || kids(n).filter((x) => !['identifier', 'method_parameters', 'self', 'constant'].includes(x.type)));
}
const ruby = {
  class(n, w) { const s = f(n, 'superclass'); w.class(n, { name: lastPart(f(n, 'name').text), bases: s ? typeList(s) : [] }, f(n, 'body')); },
  module(n, w) { w.class(n, { name: lastPart(f(n, 'name').text), kind: 'module' }, f(n, 'body')); },
  singleton_class(n, w) { const s = w.singleton; w.singleton = true; w.children(f(n, 'body')); w.singleton = s; },
  method: rbFunc, singleton_method: rbFunc,
  identifier(n, w) {
    const t = n.text;
    if (w.cls && !w.fn) { if (/^(private|protected|public)$/.test(t)) w.access = t; return; }
    if (RB_KEYWORDS.has(t) || !/^[a-z_]\w*[?!]?$/.test(t)) return;
    for (let s = w.fn; s; s = s.parentFn) if (s.locals.has(t)) return;
    if (w.top.locals.has(t)) return;
    w.record([{ n: t, call: true, bare: true }], n);
  },
  method_parameters() {}, block_parameters(n, w) { for (const x of kids(n)) if (x.type === 'identifier') w.bind(x.text, { unknown: true }); },
  assignment(n, w) {
    const l = f(n, 'left');
    const r = f(n, 'right');
    if (l.type === 'identifier') w.bind(l.text, w.value(r));
    else if (l.type === 'instance_variable') w.attr({ name: l.text.slice(1), visibility: 'private', ...w.value(r) });
    w.visit(r);
  },
  call(n, w) {
    const m = f(n, 'method');
    const args = kids(f(n, 'arguments'));
    if (!f(n, 'receiver') && w.cls && !w.fn && m) {
      if (/^(include|extend|prepend)$/.test(m.text)) { for (const a of args) if (/constant|scope/.test(a.type)) w.cls.bases.push({ name: lastPart(a.text), text: a.text }); return; }
      if (/^attr_(reader|writer|accessor)$/.test(m.text)) { for (const a of args) w.attr({ name: a.text.replace(/^:/, ''), visibility: 'public' }); return; }
      if (/^(private|protected)$/.test(m.text)) { const s = w.access; w.access = m.text; args.forEach((a) => w.visit(a)); w.access = s; return; }
    }
    if (m && /^require/.test(m.text) && args[0]?.type === 'string') { w.imports.push({ local: '', name: '*', source: strip(args[0].text), include: true }); return; }
    w.call(n);
    if (f(n, 'receiver')) w.visit(f(n, 'receiver'));
    for (const x of kids(n)) if (x.startIndex !== m?.startIndex && x.startIndex !== f(n, 'receiver')?.startIndex) w.visit(x);
  },
};

// ---- Kotlin --------------------------------------------------------------------------------

const KT_TYPE = /^(user_type|nullable_type|function_type|parenthesized_type)$/;
const ktType = (n) => kids(n).find((x) => KT_TYPE.test(x.type));
function ktClass(n, w) {
  const nm = kid(n, 'type_identifier') || kid(n, 'simple_identifier');
  const head = w.head(n, nm);
  const kind = n.type === 'object_declaration' ? 'object' : /\sinterface\s/.test(head) ? 'interface' : /\senum\s/.test(head) ? 'enum' : /\sdata\s/.test(head) ? 'record' : 'class';
  const bases = kids(n).filter((x) => x.type === 'delegation_specifier').map((x) => { const t = kids(x)[0]; const s = t.type === 'constructor_invocation' ? kids(t)[0].text : t.text; return { name: baseType(s), text: squash(s) }; });
  const ps = kids(kid(n, 'primary_constructor')).filter((p) => p.type === 'class_parameter');
  const attributes = ps.filter((p) => kid(p, 'binding_pattern_kind')).map((p) => { const id = kid(p, 'simple_identifier'); return { ...typed(id.text, ktType(p)), visibility: w.mods(p, id).visibility }; });
  w.class(n, { name: nm.text, kind, bases, attributes, abstract: /\sabstract\s/.test(head) }, kid(n, 'class_body', 'enum_class_body'));
}
const kotlin = {
  class_declaration: ktClass, object_declaration: ktClass,
  companion_object(n, w) { const s = w.singleton; w.singleton = true; w.children(kid(n, 'class_body')); w.singleton = s; },
  enum_entry(n, w) { w.attr({ name: kids(n).find((x) => x.type === 'simple_identifier').text, literal: true }); return false; },
  function_declaration(n, w) {
    const ks = kids(n);
    const pi = ks.findIndex((x) => x.type === 'function_value_parameters');
    const nm = ks.slice(0, pi).reverse().find((x) => x.type === 'simple_identifier');
    if (!nm) return false;
    const body = kid(n, 'function_body');
    const recv = ks.slice(0, pi).find((x) => KT_TYPE.test(x.type));
    const m = w.mods(n, nm);
    const extra = recv && !w.cls ? { extends: squash(recv.text) } : {};
    w.func(n, { name: nm.text, params: kids(ks[pi]).filter((p) => p.type === 'parameter').map((p) => typed(kid(p, 'simple_identifier').text, ktType(p))), returns: typeText(ks.slice(pi + 1).find((x) => KT_TYPE.test(x.type))), ...m, static: !!w.singleton, abstract: m.abstract || (w.cls?.kind === 'interface' && !body), ...extra }, body);
  },
  property_declaration(n, w) {
    const v = kid(n, 'variable_declaration');
    if (!v) return false;
    const name = kid(v, 'simple_identifier').text;
    const t = ktType(v);
    const ks = kids(n);
    const val = ks.slice(ks.findIndex((x) => x.type === 'variable_declaration') + 1).find((x) => !/getter|setter/.test(x.type));
    if (w.cls && !w.fn) w.attr({ name, ...pickMods(w.mods(n, v)), static: !!w.singleton, ...(t ? { type: typeText(t) } : w.value(val)) });
    else w.bind(name, t ? { type: typeText(t) } : w.value(val));
    return false;
  },
  import_header(n, w) { const s = kids(n)[0]?.text || ''; const as = kid(n, 'import_alias'); w.imports.push({ local: as ? kids(as)[0].text : lastPart(s), name: lastPart(s), source: s }); },
  package_header() {},
};

// ---- Swift ------------------------------------------------------------------------------------

function swClass(n, w) {
  const nm = f(n, 'name');
  const head = w.head(n, nm);
  const bases = kids(n).filter((x) => x.type === 'inheritance_specifier').map((x) => ({ name: baseType(x.text), text: squash(x.text) }));
  const body = f(n, 'body');
  if (/\sextension\s/.test(head)) {
    for (const b of bases) w.implements.push({ cls: lastPart(nm.text), base: b.name, text: b.text });
    w.within({ name: lastPart(nm.text), ref: true }, body);
    return;
  }
  const kind = n.type === 'protocol_declaration' ? 'interface' : /\sstruct\s/.test(head) ? 'struct' : /\senum\s/.test(head) ? 'enum' : /\sactor\s/.test(head) ? 'actor' : 'class';
  w.class(n, { name: nm.text, kind, bases }, body);
}
function swFunc(n, w) {
  const nm = n.type === 'init_declaration' ? null : f(n, 'name');
  const params = kids(n).filter((x) => x.type === 'parameter').map((p) => { const ids = kids(p).filter((x) => x.type === 'simple_identifier'); return typed((ids[1] || ids[0])?.text || '', kids(p).find((x) => /type/.test(x.type))); });
  const body = f(n, 'body');
  const ret = nm && /->\s*([^{]+?)\s*(\{|where\b|$)/s.exec(n.text.slice(0, body ? body.startIndex - n.startIndex : undefined).replace(/^[\s\S]*\)/, (s) => (s.includes('->') ? s.slice(s.lastIndexOf('->')) : '')));
  const m = w.mods(n, nm);
  w.func(n, { name: nm ? nm.text : 'init', params, returns: ret ? squash(ret[1]) : '', ...m, static: m.static || /\sclass\s+func/.test(w.head(n, nm)), async: /\)\s*async\b/.test(n.text.slice(0, 400)), abstract: n.type === 'protocol_function_declaration', isConstructor: !nm }, body);
}
const swift = {
  class_declaration: swClass, protocol_declaration: swClass, function_declaration: swFunc, init_declaration: swFunc, protocol_function_declaration: swFunc,
  enum_entry(n, w) { for (const x of kids(n)) if (x.type === 'simple_identifier') w.attr({ name: x.text, literal: true }); },
  property_declaration: swProp, protocol_property_declaration: swProp,
  import_declaration() {},
};
function swProp(n, w) {
  const p = f(n, 'name');
  if (!p) return false;
  const t = kid(n, 'type_annotation');
  const val = t ? { type: typeText(t) } : w.value(f(n, 'value'));
  if (w.cls && !w.fn) w.attr({ name: p.text, ...pickMods(w.mods(n, p)), ...val });
  else w.bind(p.text, val);
  return false;
}

const HANDLERS = { javascript: js, typescript: js, tsx: js, python, java, c_sharp, c, cpp: c, go, rust, php, ruby, kotlin, swift };

module.exports = { extract: (root, lang, source) => new Walker(root, lang, source).run(), baseType, UNWRAP };
