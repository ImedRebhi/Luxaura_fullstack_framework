'use strict';

/**
 * Luxaura v3 — Test Suite
 * Run: node test/run-tests.js
 *
 * Covers every known bug from v1/v2 plus new inline binding tests.
 */

const { LuxParser }                    = require('../src/parser');
const { LuxCompiler, resolvePaintProp } = require('../src/compiler');

let passed = 0, failed = 0;
const errors = [];

function test(name, fn) {
  try {
    fn();
    console.log('  \x1b[32m✔\x1b[0m  ' + name);
    passed++;
  } catch(e) {
    console.error('  \x1b[31m✖\x1b[0m  ' + name + '\n     \x1b[33m' + e.message + '\x1b[0m');
    errors.push({ name, msg: e.message });
    failed++;
  }
}

function assert(c, m)   { if (!c) throw new Error(m || 'assertion failed'); }
function eq(a, b, l)    { const as=JSON.stringify(a), bs=JSON.stringify(b); if(as!==bs) throw new Error((l?l+': ':'')+`expected ${bs}, got ${as}`); }
function has(s,sub,l)   { if(!s.includes(sub)) throw new Error((l?l+': ':'')+`expected to include "${sub}"`); }
function hasNot(s,sub,l){ if(s.includes(sub))  throw new Error((l?l+': ':'')+`must NOT include "${sub}"`); }

function compile(src, name) {
  name = name || 'Test';
  const ast = new LuxParser(src, name + '.lux').parse();
  return new LuxCompiler(ast, { componentName: name }).compile();
}

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Parser — receive\x1b[0m\n');

test('parses single receive', () => {
  const ast = new LuxParser('receive\n    title: String\n').parse();
  eq(ast.receive.length, 1);
  eq(ast.receive[0].name, 'title');
  eq(ast.receive[0].dataType, 'String');
});
test('parses receive with numeric default', () => {
  eq(new LuxParser('receive\n    n: Number = 7\n').parse().receive[0].defaultValue, 7);
});
test('parses receive with string default', () => {
  eq(new LuxParser('receive\n    t: String = "hi"\n').parse().receive[0].defaultValue, 'hi');
});
test('parses receive with boolean default', () => {
  eq(new LuxParser('receive\n    v: Boolean = true\n').parse().receive[0].defaultValue, true);
});
test('parses multiple receives', () => {
  const ast = new LuxParser('receive\n    a: String\n    b: Number = 0\n').parse();
  eq(ast.receive.length, 2);
});

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Parser — signal\x1b[0m\n');

test('parses numeric signal', () => { eq(new LuxParser('signal\n    x: 0\n').parse().signal[0].value, 0); });
test('parses string signal',  () => { eq(new LuxParser('signal\n    s: "hi"\n').parse().signal[0].value, 'hi'); });
test('parses boolean signal', () => { eq(new LuxParser('signal\n    b: true\n').parse().signal[0].value, true); });
test('parses null signal',    () => { eq(new LuxParser('signal\n    u: null\n').parse().signal[0].value, null); });
test('parses multiple signals', () => {
  const ast = new LuxParser('signal\n    a: 0\n    b: "x"\n    c: false\n').parse();
  eq(ast.signal.length, 3);
  eq(ast.signal[0].name, 'a');
  eq(ast.signal[1].name, 'b');
  eq(ast.signal[2].name, 'c');
});

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Parser — vault\x1b[0m\n');

test('parses vault block type', () => {
  const ast = new LuxParser('vault\n    action hello():\n        return 1\n').parse();
  assert(ast.vault !== null);
  eq(ast.vault.type, 'VaultBlock');
});
test('extracts action name', () => {
  eq(new LuxParser('vault\n    action getData(id):\n        return id\n').parse().vault.actions[0].name, 'getData');
});
test('extracts action params', () => {
  eq(new LuxParser('vault\n    action save(a, b):\n        return 1\n').parse().vault.actions[0].params, ['a','b']);
});
test('extracts multi-line action body', () => {
  const src = 'vault\n    action fn():\n        const x = 1\n        return x\n';
  const ast = new LuxParser(src).parse();
  assert(ast.vault.actions[0].body.includes('const x'));
  assert(ast.vault.actions[0].body.includes('return x'));
});
test('pull translates to require', () => {
  const src = 'vault\n    pull db from "luxaura/db"\n    action q():\n        return 1\n';
  const ast = new LuxParser(src).parse();
  assert(ast.vault.importLines[0].includes("require('luxaura/db')"));
});
test('multiple pull lines', () => {
  const src = 'vault\n    pull db from "luxaura/db"\n    pull auth from "luxaura/auth"\n    action q():\n        return 1\n';
  const ast = new LuxParser(src).parse();
  eq(ast.vault.importLines.length, 2);
});

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Parser — paint\x1b[0m\n');

test('parses self selector', () => {
  const ast = new LuxParser('paint\n    self\n        breathe: 4\n').parse();
  eq(ast.paint[0].selector, 'self');
  eq(ast.paint[0].props.breathe, 4);
});
test('parses token value', () => {
  eq(new LuxParser('paint\n    self\n        glow: soft\n').parse().paint[0].props.glow, 'soft');
});
test('parses multiple rules', () => {
  const ast = new LuxParser('paint\n    self\n        breathe: 4\n    Headline\n        size: titan\n').parse();
  eq(ast.paint.length, 2);
  eq(ast.paint[1].selector, 'Headline');
});

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Parser — canvas\x1b[0m\n');

test('parses single root node', () => {
  const ast = new LuxParser('canvas\n    Frame\n').parse();
  assert(ast.canvas !== null);
  eq(ast.canvas.name, 'Frame');
});
test('parses plain text', () => {
  const ast = new LuxParser('canvas\n    Frame\n        Body "Hello"\n').parse();
  eq(ast.canvas.children[0].text, 'Hello');
});
test('parses solo binding <<var>>', () => {
  const ast = new LuxParser('canvas\n    Frame\n        Headline "<<myVar>>"\n').parse();
  eq(ast.canvas.children[0].binding, 'myVar');
  assert(!ast.canvas.children[0].text, 'should NOT have text');
  assert(!ast.canvas.children[0].template, 'should NOT have template');
});
test('parses inline binding <<var>> inside text', () => {
  // THE KEY BUG FIX: "Hello <<n>> world" → template field
  const ast = new LuxParser('canvas\n    Frame\n        Body "Hello <<n>> world"\n').parse();
  const node = ast.canvas.children[0];
  assert(!node.binding,  'should NOT be solo binding');
  assert(!node.text,     'should NOT be plain text');
  assert(node.template === 'Hello <<n>> world', 'should be template: ' + node.template);
});
test('parses binding at start of text', () => {
  const ast = new LuxParser('canvas\n    Frame\n        Body "<<name>> is online"\n').parse();
  const node = ast.canvas.children[0];
  assert(node.template === '<<name>> is online', 'template: ' + node.template);
});
test('parses multiple bindings in text', () => {
  const ast = new LuxParser('canvas\n    Frame\n        Body "<<a>> and <<b>>"\n').parse();
  const node = ast.canvas.children[0];
  assert(node.template === '<<a>> and <<b>>', 'template: ' + node.template);
});
test('parses nested nodes', () => {
  const ast = new LuxParser('canvas\n    Scene\n        Strip\n            Headline "A"\n            Body "B"\n').parse();
  eq(ast.canvas.name, 'Scene');
  eq(ast.canvas.children[0].name, 'Strip');
  eq(ast.canvas.children[0].children.length, 2);
});
test('parses when handler', () => {
  const ast = new LuxParser('canvas\n    Frame\n        Trigger "Go"\n            when click:\n').parse();
  const handler = ast.canvas.children[0].children.find(c => c.type === 'WhenHandler');
  assert(handler, 'WhenHandler not found');
  eq(handler.event, 'click');
});
test('attaches else block to preceding if', () => {
  const ast = new LuxParser('canvas\n    Frame\n        if ready:\n            Body "Yes"\n        else:\n            Body "No"\n').parse();
  const ifNode = ast.canvas.children[0];
  eq(ifNode.type, 'IfNode');
  eq(ifNode.children[0].text, 'Yes');
  eq(ifNode.elseChildren[0].text, 'No');
});
test('parses component prop lines under custom node', () => {
  const ast = new LuxParser('canvas\n    HeroSection\n        title: "Hello"\n        summary: "World"\n').parse();
  eq(ast.canvas.name, 'HeroSection');
  eq(ast.canvas.props.title, 'Hello');
  eq(ast.canvas.props.summary, 'World');
});
test('parses inline props', () => {
  const ast = new LuxParser('canvas\n    Frame\n        Field kind:"email" hint:"Enter email"\n').parse();
  eq(ast.canvas.children[0].props.kind, 'email');
  eq(ast.canvas.children[0].props.hint, 'Enter email');
});
test('ignores comments', () => {
  const ast = new LuxParser('canvas\n    # comment\n    Frame\n').parse();
  eq(ast.canvas.name, 'Frame');
});
test('empty file is valid', () => {
  const ast = new LuxParser('').parse();
  eq(ast.receive, []);
  eq(ast.signal, []);
  assert(ast.vault === null);
  assert(ast.canvas === null);
});

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Compiler — paint tokens\x1b[0m\n');

test('breathe: 4 → 16px',    () => eq(resolvePaintProp('breathe',4),   'padding: 16px;'));
test('breathe: 0 → 0px',     () => eq(resolvePaintProp('breathe',0),   'padding: 0px;'));
test('push: 4 → 16px',       () => eq(resolvePaintProp('push',4),      'margin: 16px;'));
test('gap: 3 → 12px',        () => eq(resolvePaintProp('gap',3),       'gap: 12px;'));
test('glow: none',            () => eq(resolvePaintProp('glow','none'), 'box-shadow: none;'));
test('glow: whisper',         () => eq(resolvePaintProp('glow','whisper'), 'box-shadow: 0 2px 10px rgba(0,0,0,0.07);'));
test('glow: soft',            () => eq(resolvePaintProp('glow','soft'), 'box-shadow: 0 4px 20px rgba(0,0,0,0.11);'));
test('glow: loud',            () => eq(resolvePaintProp('glow','loud'), 'box-shadow: 0 8px 32px rgba(0,0,0,0.22);'));
test('curve: none',           () => eq(resolvePaintProp('curve','none'),   'border-radius: 0;'));
test('curve: gentle',         () => eq(resolvePaintProp('curve','gentle'), 'border-radius: 4px;'));
test('curve: smooth',         () => eq(resolvePaintProp('curve','smooth'), 'border-radius: 8px;'));
test('curve: round',          () => eq(resolvePaintProp('curve','round'),  'border-radius: 16px;'));
test('curve: pill',           () => eq(resolvePaintProp('curve','pill'),   'border-radius: 9999px;'));
test('size: tiny',            () => eq(resolvePaintProp('size','tiny'),    'font-size: 0.65rem;'));
test('size: titan',           () => eq(resolvePaintProp('size','titan'),   'font-size: 3rem;'));
test('size: mega',            () => eq(resolvePaintProp('size','mega'),    'font-size: 4rem;'));
test('weight: feather',       () => eq(resolvePaintProp('weight','feather'),'font-weight: 100;'));
test('weight: strong',        () => eq(resolvePaintProp('weight','strong'), 'font-weight: 700;'));
test('weight: heavy',         () => eq(resolvePaintProp('weight','heavy'),  'font-weight: 900;'));
test('ink passthrough',       () => eq(resolvePaintProp('ink','#fff'),    'color: #fff;'));
test('fill passthrough',      () => eq(resolvePaintProp('fill','#000'),   'background: #000;'));
test('unknown → kebab-case',  () => eq(resolvePaintProp('minHeight','100vh'), 'min-height: 100vh;'));

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Compiler — clientJS\x1b[0m\n');

test('uses __Lux__.define', () => {
  has(compile('canvas\n    Frame\n').clientJS, '__Lux__.define(');
});
test('wraps in IIFE with window.__Lux__', () => {
  has(compile('canvas\n    Frame\n').clientJS, 'window.__Lux__');
});
test('signals object is injected', () => {
  const out = compile('signal\n    count: 0\n    name: "hi"\n');
  has(out.clientJS, 'signals:', 'signals key missing');
  has(out.clientJS, '"count"', 'count key missing');
  has(out.clientJS, '"name"',  'name key missing');
});
test('input defaults are injected', () => {
  const out = compile('receive\n    title: String = "Hello"\n');
  has(out.clientJS, 'inputDefaults:');
  has(out.clientJS, '"title": "Hello"');
});
test('inputs array is injected', () => {
  has(compile('receive\n    title: String\n').clientJS, "'title'");
});
test('render function present', () => {
  has(compile('canvas\n    Frame\n').clientJS, 'render:');
  has(compile('canvas\n    Frame\n').clientJS, 'function(ctx)');
});
test('mounted function present', () => {
  has(compile('canvas\n    Frame\n').clientJS, 'mounted:');
});
test('event bodies translate flash api to ctx.flash', () => {
  const out = compile('canvas\n    Frame\n        Trigger "Go"\n            when click:\n                flash.ok("saved")\n');
  has(out.clientJS, 'ctx.flash.ok("saved");');
});
test('event handlers are scoped to unique node keys', () => {
  const out = compile('canvas\n    Frame\n        Trigger "A"\n            when click:\n                console.log("a")\n        Trigger "B"\n            when click:\n                console.log("b")\n');
  has(out.clientJS, "data-lux-key=");
  has(out.clientJS, "__Lux__.when(el, '0.0'");
  has(out.clientJS, "__Lux__.when(el, '0.1'");
});
test('custom craft-style nodes compile as nested components', () => {
  const out = compile('canvas\n    Scene\n        HeroSection title:"Hello"\n');
  has(out.clientJS, "__Lux__.renderComponent('HeroSection'");
  has(out.clientJS, "'title': 'Hello'");
});
test('generic attrs compile on built-in nodes', () => {
  const out = compile('canvas\n    Chapter id:"projects" dataRole:"work"\n');
  has(out.clientJS, 'id="projects"');
  has(out.clientJS, 'dataRole="work"');
});
test('bound generic attrs compile through ctx.get', () => {
  const out = compile('receive\n    sectionId: String = "about"\ncanvas\n    Chapter id:[[sectionId]]\n');
  has(out.clientJS, "id=\"' + String(ctx.get('sectionId')) + '\"");
});

// ── THE KEY BUG: inline bindings must be interpolated ────────────────────────
test('INLINE BINDING: "Hello <<n>>" → ctx.get(n) in output', () => {
  const out = compile('canvas\n    Frame\n        Body "Hello <<n>>"\n');
  has(out.clientJS, "ctx.get('n')", 'inline binding not interpolated');
  hasNot(out.clientJS, '<<n>>', 'raw <<n>> must not appear in output');
});
test('INLINE BINDING: "Count: <<count>> items" → both literal + binding', () => {
  const out = compile('canvas\n    Frame\n        Body "Count: <<count>> items"\n');
  has(out.clientJS, "ctx.get('count')");
  has(out.clientJS, "'Count: '");
  has(out.clientJS, "' items'");
  hasNot(out.clientJS, '<<count>>');
});
test('INLINE BINDING: multiple <<a>> and <<b>>', () => {
  const out = compile('canvas\n    Frame\n        Body "<<a>> and <<b>>"\n');
  has(out.clientJS, "ctx.get('a')");
  has(out.clientJS, "ctx.get('b')");
  hasNot(out.clientJS, '<<a>>');
  hasNot(out.clientJS, '<<b>>');
});
test('SOLO BINDING: Headline "<<title>>" → ctx.get(title)', () => {
  const out = compile('canvas\n    Frame\n        Headline "<<title>>"\n');
  has(out.clientJS, "ctx.get('title')");
  hasNot(out.clientJS, '<<title>>');
});
test('plain text unchanged', () => {
  const out = compile('canvas\n    Frame\n        Body "Hello World"\n');
  has(out.clientJS, "'Hello World'");
});

// ── Other render checks ───────────────────────────────────────────────────────
test('Frame → lux-frame class',   () => has(compile('canvas\n    Frame\n').clientJS, 'lux-frame'));
test('Ribbon → nav element',       () => has(compile('canvas\n    Ribbon\n').clientJS, '<nav'));
test('Trigger → button element',   () => has(compile('canvas\n    Trigger "X"\n').clientJS, '<button'));
test('Field → input element',      () => has(compile('canvas\n    Field\n').clientJS, '<input'));
test('Toggle → checkbox',          () => has(compile('canvas\n    Toggle\n').clientJS, 'type="checkbox"'));
test('Picture → decoding=async by default', () => {
  const out = compile('canvas\n    Frame\n        Picture src:"x.jpg"\n').clientJS;
  has(out, 'decoding="async"');
  hasNot(out, 'loading="lazy"');
});
test('Picture keeps explicit loading and fetchpriority', () => {
  const out = compile('canvas\n    Frame\n        Picture src:"x.jpg" loading:"lazy" fetchpriority:"high"\n').clientJS;
  has(out, 'loading="lazy"');
  has(out, 'fetchpriority="high"');
});
test('Field kind:textarea → textarea element', () => {
  has(compile('canvas\n    Frame\n        Field kind:"textarea"\n').clientJS, '<textarea');
});
test('Anchor → footer',            () => has(compile('canvas\n    Anchor\n').clientJS, '<footer'));
test('Drawer → aside',             () => has(compile('canvas\n    Drawer\n').clientJS, '<aside'));
test('Headline depth 0 → h1',      () => has(compile('canvas\n    Headline "X"\n').clientJS, '<h1'));
test('Headline depth 1 → h2',      () => has(compile('canvas\n    Frame\n        Headline "X"\n').clientJS, '<h2'));
test('uses data-lux (not data-lux-id)', () => has(compile('canvas\n    Frame\n').clientJS, 'data-lux'));
test('self paint class is emitted on root node', () => {
  has(compile('paint\n    self\n        fill: #000\ncanvas\n    Scene\n').clientJS, 'lux-scene-test');
});
test('if node does not swallow sibling markup', () => {
  const out = compile('signal\n    ready: false\ncanvas\n    Scene\n        Stack\n            Body "Before"\n            if ready:\n                Body "Shown"\n            Body "After"\n');
  has(out.clientJS, "'Before'");
  has(out.clientJS, "'After'");
  has(out.clientJS, "((ctx.get('ready')) ? (");
});
test('if condition keeps string literals intact', () => {
  const out = compile('signal\n    mode: "programming"\ncanvas\n    Scene\n        if mode == "programming":\n            Body "Yes"\n        else:\n            Body "No"\n');
  has(out.clientJS, `ctx.get('mode') == "programming"`);
  hasNot(out.clientJS, `"ctx.get('programming')"`);
});
test('loop property access does not become user.ctx.get(...)', () => {
  const out = compile('signal\n    users: []\ncanvas\n    Scene\n        for user in users:\n            if user.active:\n                Body "<<user.name>>"\n');
  has(out.clientJS, 'user.active');
  has(out.clientJS, 'user.name');
  hasNot(out.clientJS, 'user.ctx.get');
});
test('deeply nested renders',      () => {
  const out = compile('canvas\n    Frame\n        Stack\n            Strip\n                Body "Deep"\n');
  has(out.clientJS, "'Deep'");
});

// ── CRITICAL: signal block NOT dropped ───────────────────────────────────────
test('SIGNAL INJECTION: signals present in clientJS', () => {
  const src = 'signal\n    count: 99\n    show: true\n\ncanvas\n    Frame\n        Body "<<count>>"\n';
  const out = compile(src, 'Widget');
  has(out.clientJS, 'signals:',   'signals key dropped');
  has(out.clientJS, '"count": 99','count signal dropped');
  has(out.clientJS, '"show": true','show signal dropped');
  has(out.clientJS, "ctx.get('count')", 'binding dropped');
});

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Compiler — Vault security (CRITICAL)\x1b[0m\n');

test('db.query NOT in clientJS', () => {
  const src = 'vault\n    pull db from "luxaura/db"\n    action save(v):\n        return db.query("INSERT INTO t VALUES (?)",[v])\n\ncanvas\n    Frame\n';
  const out = compile(src);
  hasNot(out.clientJS, 'db.query',   'db.query leaked to browser');
  hasNot(out.clientJS, 'luxaura/db', 'import leaked to browser');
});
test('secret value NOT in clientJS', () => {
  hasNot(compile('vault\n    action secret():\n        return "SUPER_SECRET_XYZ"\n\ncanvas\n    Frame\n').clientJS, 'SUPER_SECRET_XYZ');
});
test('SQL NOT in clientJS', () => {
  hasNot(compile('vault\n    action q():\n        return db.query("SELECT * FROM users")\n\ncanvas\n    Frame\n').clientJS, 'SELECT *');
});
test('vaultJS has module.exports', () => {
  has(compile('vault\n    action ping():\n        return 1\n').vaultJS, 'module.exports');
});
test('vaultJS has async function', () => {
  has(compile('vault\n    action getData(id):\n        return id\n').vaultJS, 'async function getData');
});
test('vaultJS function is properly closed', () => {
  const src = 'vault\n    action getItems():\n        return [\n            { id: 1 },\n            { id: 2 }\n        ]\n';
  const vaultJS = compile(src).vaultJS;
  // Validate it's syntactically valid JS by counting braces
  const opens  = (vaultJS.match(/\{/g) || []).length;
  const closes = (vaultJS.match(/\}/g) || []).length;
  eq(opens, closes, 'brace mismatch — unclosed function');
  has(vaultJS, 'module.exports');
  // Confirm function body includes the array
  has(vaultJS, 'getItems');
  has(vaultJS, 'return [');
});
test('vaultJS with pull imports', () => {
  const src = 'vault\n    pull db from "luxaura/db"\n    pull auth from "luxaura/auth"\n    action q(id):\n        return db.query("SELECT 1")\n';
  const vaultJS = compile(src).vaultJS;
  has(vaultJS, "require('luxaura/db')");
  has(vaultJS, "require('luxaura/auth')");
  has(vaultJS, 'async function q');
  has(vaultJS, 'module.exports');
  hasNot(vaultJS, '__Lux__');
});
test('no vault → empty module.exports', () => {
  has(compile('canvas\n    Frame\n').vaultJS, 'module.exports = {}');
});

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Compiler — paintCSS\x1b[0m\n');

test('no paint → empty string',    () => eq(compile('canvas\n    Frame\n').paintCSS, ''));
test('self → component class',     () => has(compile('paint\n    self\n        breathe: 4\n','Widget').paintCSS, 'lux-scene-widget'));
test('breathe resolved',           () => has(compile('paint\n    self\n        breathe: 4\n').paintCSS, 'padding'));
test('glow: soft → box-shadow',    () => has(compile('paint\n    self\n        glow: soft\n').paintCSS, 'box-shadow'));
test('curve: round → 16px',        () => has(compile('paint\n    self\n        curve: round\n').paintCSS, 'border-radius: 16px'));
test('size: titan → 3rem',         () => has(compile('paint\n    self\n        size: titan\n').paintCSS, 'font-size: 3rem'));
test('hex color passthrough',      () => has(compile('paint\n    self\n        ink: #6c63ff\n').paintCSS, '#6c63ff'));

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Compiler — HTML shell\x1b[0m\n');

test('has DOCTYPE',                () => has(compile('canvas\n    Frame\n').html, '<!DOCTYPE html>'));
test('links luxaura.min.css',      () => has(compile('canvas\n    Frame\n').html, 'luxaura.min.css'));
test('links luxaura.min.js',       () => has(compile('canvas\n    Frame\n').html, 'luxaura.min.js'));
test('has lux-stage',              () => has(compile('canvas\n    Frame\n').html, 'id="lux-stage"'));
test('uses paint.css',             () => has(compile('canvas\n    Frame\n').html, 'paint.css'));
test('uses window.__Lux__.launch', () => has(compile('canvas\n    Frame\n','MyApp').html, "__Lux__.launch('MyApp'"));
test('scripts are deferred',       () => has(compile('canvas\n    Frame\n').html, 'defer'));
test('launch waits for DOMContentLoaded', () => has(compile('canvas\n    Frame\n','MyApp').html, "DOMContentLoaded"));
test('has charset',                () => has(compile('canvas\n    Frame\n').html, 'charset'));
test('has viewport',               () => has(compile('canvas\n    Frame\n').html, 'viewport'));

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Full pipeline\x1b[0m\n');

const FULL = `
receive
    title: String = "My App"
    sub:   String = "Built with Luxaura"
signal
    count: 0
    user:  "Guest"
    loading: false
vault
    pull db   from "luxaura/db"
    pull auth from "luxaura/auth"
    action getUser(id):
        return db.query("SELECT * FROM users WHERE id = ?", [id])
    action logAction(val):
        return db.insert("log", { val })
paint
    self
        breathe: 8
        fill: #0d0d1a
    Headline
        size: titan
        weight: heavy
        ink: #ffffff
    Trigger
        curve: pill
        glow: soft
canvas
    Scene
        Stack
            Headline "<<title>>"
            Body "Hello <<user>>, count is <<count>>"
            Strip
                Trigger "Load"
                    when click:
                Trigger "Reset"
                    when click:
`.trim();

test('all 5 AST blocks populated', () => {
  const ast = new LuxParser(FULL, 'App.lux').parse();
  eq(ast.receive.length, 2);
  eq(ast.signal.length,  3);
  assert(ast.vault !== null);
  eq(ast.paint.length,   3);
  assert(ast.canvas !== null);
  eq(ast.canvas.name, 'Scene');
});
test('vault has 2 actions + 2 imports', () => {
  const ast = new LuxParser(FULL, 'App.lux').parse();
  eq(ast.vault.actions.length, 2);
  eq(ast.vault.importLines.length, 2);
  eq(ast.vault.actions[0].name, 'getUser');
  eq(ast.vault.actions[1].name, 'logAction');
});
test('inline bindings in Body "Hello <<user>>, count is <<count>>"', () => {
  const out = new LuxCompiler(new LuxParser(FULL,'App.lux').parse(),{componentName:'App'}).compile();
  has(out.clientJS, "ctx.get('user')");
  has(out.clientJS, "ctx.get('count')");
  hasNot(out.clientJS, '<<user>>');
  hasNot(out.clientJS, '<<count>>');
});
test('clientJS safe — no vault code', () => {
  const out = new LuxCompiler(new LuxParser(FULL,'App.lux').parse(),{componentName:'App'}).compile();
  hasNot(out.clientJS, 'db.query',     'db.query leaked');
  hasNot(out.clientJS, 'luxaura/db',   'db import leaked');
  hasNot(out.clientJS, 'luxaura/auth', 'auth import leaked');
  hasNot(out.clientJS, 'SELECT *',     'SQL leaked');
  has(out.clientJS,    'signals:',     'signals missing');
  has(out.clientJS,    '"count": 0',   'count signal missing');
  has(out.clientJS,    '"user"',        'user signal missing');
});
test('vaultJS correct', () => {
  const out = new LuxCompiler(new LuxParser(FULL,'App.lux').parse(),{componentName:'App'}).compile();
  has(out.vaultJS, 'async function getUser');
  has(out.vaultJS, 'async function logAction');
  has(out.vaultJS, "require('luxaura/db')");
  has(out.vaultJS, 'module.exports');
});
test('paintCSS correct', () => {
  const out = new LuxCompiler(new LuxParser(FULL,'App.lux').parse(),{componentName:'App'}).compile();
  has(out.paintCSS, 'padding');
  has(out.paintCSS, 'font-size');
  has(out.paintCSS, 'font-weight');
  has(out.paintCSS, 'box-shadow');
  has(out.paintCSS, 'border-radius');
});

// ════════════════════════════════════════════════
console.log('\n\x1b[36m▸ Edge cases\x1b[0m\n');

test('only canvas — other blocks empty', () => {
  const ast = new LuxParser('canvas\n    Frame\n').parse();
  eq(ast.receive,[]);
  eq(ast.signal,[]);
  assert(ast.vault===null);
  eq(ast.paint,[]);
});
test('all layout nodes compile', () => {
  ['Frame','Strip','Stack','Mosaic','Scene'].forEach(n => {
    assert(compile('canvas\n    '+n+'\n').clientJS.length > 0, n+' failed');
  });
});
test('all semantic nodes compile', () => {
  ['Ribbon','Drawer','Anchor','Crown','Headline','Body','Trigger','Field','Vessel','Toggle','Plate','Mark','Roster','Entry'].forEach(n => {
    assert(compile('canvas\n    '+n+'\n').clientJS.length > 0, n+' failed');
  });
});
test('binding not confused with plain text', () => {
  const node = new LuxParser('canvas\n    Frame\n        Headline "<<myVar>>"\n').parse().canvas.children[0];
  eq(node.binding, 'myVar');
  assert(!node.text && !node.template);
});
test('plain text not confused with binding', () => {
  const node = new LuxParser('canvas\n    Frame\n        Body "Hello World"\n').parse().canvas.children[0];
  eq(node.text, 'Hello World');
  assert(!node.binding && !node.template);
});
test('Windows CRLF line endings parsed correctly', () => {
  const src = 'signal\r\n    x: 5\r\ncanvas\r\n    Frame\r\n';
  const ast = new LuxParser(src, 'test.lux').parse();
  eq(ast.signal[0].value, 5);
  assert(ast.canvas !== null);
});

// ════════════════════════════════════════════════
const total = passed + failed;
const bar = '\u2500'.repeat(54);
console.log('\n' + bar);
console.log('  Tests   : ' + total);
console.log('  \x1b[32mPassed  : ' + passed + '\x1b[0m');
if (failed > 0) {
  console.log('  \x1b[31mFailed  : ' + failed + '\x1b[0m\n\n  Failed tests:');
  errors.forEach(e => console.log('    \u2022 ' + e.name + '\n      ' + e.msg));
  console.log();
  process.exit(1);
} else {
  console.log('  Failed  : 0');
  console.log('\n  \x1b[32m\u2714  All ' + total + ' tests passed!\x1b[0m\n');
}
