#!/usr/bin/env node
'use strict';

/**
 * Luxaura CLI v3 – Final
 *
 * Commands:
 *   luxaura release <n>      — Bootstrap a new project
 *   luxaura ignite           — Dev server + live reload + hot restart (press R)
 *   luxaura forge            — Production build
 *   luxaura component <n>    — Scaffold a UI component
 *   luxaura service <n>      — Scaffold a vault service
 *   luxaura module <n>       — Scaffold a shared module
 *   luxaura bring <lib>      — Install an external library
 *   luxaura polish           — Auto-format .lux files
 *   luxaura shield           — Security scan
 *   luxaura help_me          — Full interactive guide
 *
 * Dev server keyboard shortcuts:
 *   R  — hot restart (full rebuild + reload all browsers)
 *   Q  — quit
 */

const { program }  = require('commander');
const chalk        = require('chalk');
const fs           = require('fs-extra');
const path         = require('path');
const chokidar     = require('chokidar');
const { execSync } = require('child_process');
const { performance } = require('perf_hooks');

// Import parser and compiler – ensure they export { LuxParser, LuxCompiler }
const { LuxParser }   = require('../src/parser');
const { LuxCompiler, NODE_TAG, NODE_CLASS, isBuiltInNode } = require('../src/compiler');
const { VaultServer } = require('../src/vault/server');

const VERSION = '3.0.0';

// ─── Logging ─────────────────────────────────────────────────────────────────

const L = {
  banner() {
    console.log(chalk.hex('#6c63ff')(`
  ██╗     ██╗   ██╗██╗  ██╗ █████╗ ██╗   ██╗██████╗  █████╗
  ██║     ██║   ██║╚██╗██╔╝██╔══██╗██║   ██║██╔══██╗██╔══██╗
  ██║     ██║   ██║ ╚███╔╝ ███████║██║   ██║██████╔╝███████║
  ██║     ██║   ██║ ██╔██╗ ██╔══██║██║   ██║██╔══██╗██╔══██║
  ███████╗╚██████╔╝██╔╝ ██╗██║  ██║╚██████╔╝██║  ██║██║  ██║
  ╚══════╝ ╚═════╝ ╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═╝╚═╝  ╚═╝`));
    console.log(chalk.hex('#a8a3ff')(`  The Intent-Driven Full-Stack Web Framework  v${VERSION}\n`));
  },
  log(m)     { console.log(chalk.hex('#6c63ff')('  ◆'), m); },
  ok(m)      { console.log(chalk.greenBright('  ✦'), m); },
  warn(m)    { console.log(chalk.yellow('  ⚠'), m); },
  err(m)     { console.error(chalk.redBright('  ✖'), m); },
  info(m)    { console.log(chalk.gray('  ·'), m); },
  dim(m)     { console.log(chalk.gray(m)); },
  hint(m)    { console.log(chalk.hex('#a8a3ff')('    →'), chalk.gray(m)); },
  divider()  { console.log(chalk.gray('  ' + '─'.repeat(52))); },
};

// ─── File utilities ───────────────────────────────────────────────────────────

function allLuxFiles(dir) {
  const results = [];
  function walk(d) {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory() && !['node_modules','depot','.git'].includes(e.name)) walk(full);
      else if (e.isFile() && e.name.endsWith('.lux')) results.push(full);
    }
  }
  walk(dir);
  return results;
}

function toPosix(p) {
  return p.replace(/\\/g, '/');
}

function relativeLuxPath(rootDir, filePath) {
  return toPosix(path.relative(rootDir, filePath));
}

function isEntryLuxFile(rootDir, filePath) {
  const rel = relativeLuxPath(rootDir, filePath);
  if (!rel || rel.startsWith('craft/') || rel.startsWith('services/')) return false;
  if (rel.startsWith('scenes/')) return true;
  return rel.split('/').length === 1;
}

function pickDefaultEntry(rootDir, files) {
  const entries = files.filter(f => isEntryLuxFile(rootDir, f));
  if (!entries.length) return null;

  const score = fp => {
    const rel = relativeLuxPath(rootDir, fp);
    if (rel === 'scenes/index.lux') return 0;
    if (rel === 'index.lux') return 1;
    if (rel.startsWith('scenes/')) return 2;
    return 3;
  };

  return entries.slice().sort((a, b) => {
    const diff = score(a) - score(b);
    return diff !== 0 ? diff : relativeLuxPath(rootDir, a).localeCompare(relativeLuxPath(rootDir, b));
  })[0];
}

function htmlShellForComponent(name, title) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title || name}</title>
  <link rel="stylesheet" href="/luxaura.min.css">
  <link rel="stylesheet" href="/paint.css">
</head>
<body>
  <div id="lux-stage" data-component="${name}"></div>
  <script src="/luxaura.min.js" defer></script>
  <script src="/app.js" defer></script>
  <script>
    window.addEventListener('DOMContentLoaded', function() {
      if (window.__Lux__) window.__Lux__.launch('${name}', '#lux-stage');
    });
  </script>
</body>
</html>`;
}

function injectStageHTML(shell, name, stageHTML) {
  return shell.replace(
    `<div id="lux-stage" data-component="${name}"></div>`,
    `<div id="lux-stage" data-component="${name}">${stageHTML || ''}</div>`
  );
}

function normalizeStaticValue(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  if ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('{') && trimmed.endsWith('}'))) {
    try {
      return Function(`return (${trimmed});`)();
    } catch (_) {
      return value;
    }
  }
  return value;
}

function escapeHTML(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function defaultInputsForAst(ast) {
  const defaults = {};
  (ast.receive || []).forEach(r => {
    if (r.defaultValue !== undefined) defaults[r.name] = normalizeStaticValue(r.defaultValue);
  });
  return defaults;
}

function defaultSignalsForAst(ast) {
  const signals = {};
  (ast.signal || []).forEach(s => {
    signals[s.name] = normalizeStaticValue(s.value);
  });
  return signals;
}

function evaluateStaticExpression(expr, scope) {
  try {
    const keys = Object.keys(scope || {});
    const vals = keys.map(k => scope[k]);
    return Function(...keys, `return (${expr});`)(...vals);
  } catch (_) {
    return '';
  }
}

function interpolateStaticTemplate(template, scope) {
  return String(template || '').replace(/<<([^>]+)>>/g, function(_, expr) {
    const value = evaluateStaticExpression(expr.trim(), scope);
    return value == null ? '' : String(value);
  });
}

function resolveStaticProp(value, scope) {
  if (value && typeof value === 'object' && value.binding) return evaluateStaticExpression(value.binding, scope);
  return normalizeStaticValue(value);
}

function createStaticContext(name, ast, inputs, registry, state) {
  return {
    name,
    ast,
    uid: String(state.uid++),
    inputs: { ...defaultInputsForAst(ast), ...(inputs || {}) },
    signals: defaultSignalsForAst(ast),
    registry,
    state,
    get(key) {
      if (Object.prototype.hasOwnProperty.call(this.inputs, key)) return this.inputs[key];
      return this.signals[key];
    }
  };
}

function buildStaticScope(ctx, extra) {
  return { ...(ctx.signals || {}), ...(ctx.inputs || {}), ...(extra || {}) };
}

function staticNodeContent(node, scope) {
  if (node.binding) {
    const value = evaluateStaticExpression(node.binding, scope);
    return value == null ? '' : escapeHTML(String(value));
  }
  if (node.template) return escapeHTML(interpolateStaticTemplate(node.template, scope));
  if (node.text) return escapeHTML(node.text);
  return '';
}

function staticExtraAttrs(node, scope) {
  const props = node.props || {};
  const reserved = new Set(['class', 'action', 'src', 'alt', 'kind', 'hint', 'placeholder', 'bind', 'to']);
  return Object.entries(props)
    .filter(([key]) => !reserved.has(key))
    .map(([key, value]) => {
      const resolved = resolveStaticProp(value, scope);
      if (typeof resolved === 'boolean') return resolved ? ` ${key}="${key}"` : '';
      if (resolved == null) return '';
      return ` ${key}="${escapeHTML(String(resolved))}"`;
    })
    .join('');
}

function renderStaticLoopBody(nodes, ctx, scope, baseKey) {
  return (nodes || [])
    .filter(c => c.type !== 'WhenHandler')
    .map((c, index) => renderStaticNode(c, ctx, scope, 0, `${baseKey || '0'}.${index}`))
    .join('');
}

function renderStaticIfNode(node, ctx, scope) {
  const pass = !!evaluateStaticExpression(node.condition, scope);
  if (pass) return renderStaticLoopBody(node.children, ctx, scope);
  if (node.elseChildren && node.elseChildren.length) return renderStaticLoopBody(node.elseChildren, ctx, scope);
  return '';
}

function renderStaticCustomComponent(node, ctx, scope, nodeKey) {
  const childAst = ctx.registry[node.name];
  if (!childAst) return '';

  const props = {};
  Object.entries(node.props || {}).forEach(([key, value]) => {
    props[key] = resolveStaticProp(value, scope);
  });

  if (!Object.prototype.hasOwnProperty.call(props, 'label')) {
    if (node.binding) props.label = evaluateStaticExpression(node.binding, scope);
    else if (node.template) props.label = interpolateStaticTemplate(node.template, scope);
    else if (node.text) props.label = node.text;
  }

  const childCtx = createStaticContext(node.name, childAst, props, ctx.registry, ctx.state);
  const childHTML = renderStaticNode(childAst.canvas, childCtx, buildStaticScope(childCtx), 0, '0');
  return `<div class="lux-component-host" data-lux-component="${escapeHTML(node.name)}" data-lux-key="${escapeHTML(nodeKey)}">${childHTML}</div>`;
}

function renderStaticNode(node, ctx, scope, depth, nodeKey) {
  if (!node) return '';
  if (node.type === 'Fragment') return renderStaticLoopBody(node.children, ctx, scope, nodeKey);
  if (node.type === 'ForNode') {
    const items = ctx.get(node.signal);
    return (Array.isArray(items) ? items : []).map(item => {
      const loopScope = { ...scope, [node.varName]: item };
      return renderStaticLoopBody(node.children, ctx, loopScope);
    }).join('');
  }
  if (node.type === 'IfNode') return renderStaticIfNode(node, ctx, scope);
  if (node.type === 'WhenHandler') return '';
  if (!isBuiltInNode(node.name)) return renderStaticCustomComponent(node, ctx, scope, nodeKey);

  let tag = NODE_TAG[node.name] || 'div';
  if (node.name === 'Field' && node.props && node.props.kind === 'textarea') tag = 'textarea';
  const actualTag = node.name === 'Headline' ? `h${Math.min(depth + 1, 6)}` : tag;
  const classes = [NODE_CLASS[node.name]];
  if (depth === 0) classes.push(`lux-scene-${ctx.name.toLowerCase()}`);
  if (node.props && node.props.class) classes.push(node.props.class);

  let attrs = ` class="${escapeHTML(classes.filter(Boolean).join(' '))}" data-lux="${escapeHTML(ctx.uid)}" data-lux-key="${escapeHTML(nodeKey)}"`;
  if (node.name === 'Picture') {
    attrs += ' decoding="async"';
    if (node.props && node.props.src) attrs += ` src="${escapeHTML(node.props.src)}"`;
    if (node.props && node.props.alt) attrs += ` alt="${escapeHTML(node.props.alt)}"`;
    if (node.props && node.props.loading) attrs += ` loading="${escapeHTML(node.props.loading)}"`;
    if (node.props && node.props.fetchpriority) attrs += ` fetchpriority="${escapeHTML(node.props.fetchpriority)}"`;
  }
  if (node.name === 'Field') {
    const kind = (node.props && node.props.kind) || 'text';
    if (actualTag === 'input') attrs += ` type="${escapeHTML(kind)}"`;
    if (node.props && (node.props.hint || node.props.placeholder)) attrs += ` placeholder="${escapeHTML(node.props.hint || node.props.placeholder)}"`;
    if (node.props && node.props.bind) attrs += ` data-lux-bind="${escapeHTML(node.props.bind)}"`;
  }
  if (node.name === 'Toggle') attrs += ' type="checkbox"';
  if (node.name === 'Pathway' && node.props && node.props.to) attrs += ` href="${escapeHTML(node.props.to)}"`;
  if (node.props && node.props.action) attrs += ` data-lux-action="${escapeHTML(node.props.action)}"`;
  attrs += staticExtraAttrs(node, scope);

  if (actualTag === 'input' || actualTag === 'img' || actualTag === 'hr') return `<${actualTag}${attrs}>`;

  const content = staticNodeContent(node, scope);
  const children = (node.children || [])
    .filter(c => c.type !== 'WhenHandler')
    .map((c, index) => renderStaticNode(c, ctx, scope, depth + 1, `${nodeKey}.${index}`))
    .join('');
  return `<${actualTag}${attrs}>${content}${children}</${actualTag}>`;
}

function renderStaticEntryComponent(name, registry) {
  const ast = registry[name];
  if (!ast || !ast.canvas) return '';
  const state = { uid: 1 };
  const ctx = createStaticContext(name, ast, {}, registry, state);
  return renderStaticNode(ast.canvas, ctx, buildStaticScope(ctx), 0, '0');
}

// ─── Build helpers ────────────────────────────────────────────────────────────

async function buildAll(rootDir, opts) {
  opts = opts || {};
  const publicDir = path.join(rootDir, 'depot', 'public');
  const vaultDir  = path.join(rootDir, 'depot', 'vault');
  fs.mkdirpSync(publicDir);
  fs.mkdirpSync(vaultDir);
  fs.readdirSync(publicDir)
    .filter(file => file.endsWith('.html'))
    .forEach(file => fs.removeSync(path.join(publicDir, file)));
  fs.readdirSync(vaultDir)
    .filter(file => file.endsWith('.js'))
    .forEach(file => fs.removeSync(path.join(vaultDir, file)));

  // Copy runtime kit (if not already present)
  const kitSrc = path.join(__dirname, '..', 'ui-kit');
  if (fs.existsSync(path.join(kitSrc, 'luxaura.min.css'))) {
    fs.copySync(path.join(kitSrc, 'luxaura.min.css'), path.join(publicDir, 'luxaura.min.css'));
    fs.copySync(path.join(kitSrc, 'luxaura.min.js'),  path.join(publicDir, 'luxaura.min.js'));
  } else {
    L.warn('UI kit (luxaura.min.css/js) not found in ui-kit/');
  }

  // Copy media assets
  const media = path.join(rootDir, 'media');
  if (fs.existsSync(media)) fs.copySync(media, path.join(publicDir, 'media'), { overwrite: true });

  // Reset paint.css and app.js for fresh bundle
  fs.writeFileSync(path.join(publicDir, 'paint.css'), '/* Luxaura Paint Bundle */\n');
  fs.writeFileSync(path.join(publicDir, 'app.js'),    '/* Luxaura App Bundle */\n');

  const files = allLuxFiles(rootDir);
  const errors = [];
  const built = [];
  const registry = {};

  for (const f of files) {
    const source = fs.readFileSync(f, 'utf8');
    const filename = path.basename(f);
    const name = filename.replace('.lux', '');

    try {
      const ast = new LuxParser(source, filename).parse();
      const output = new LuxCompiler(ast, { componentName: name }).compile();
      built.push({ filePath: f, filename, name, ast, output });
      registry[name] = ast;
    } catch (e) {
      errors.push({ file: path.relative(rootDir, f), message: e.message });
    }
  }

  for (const item of built) {
    const appPath = path.join(publicDir, 'app.js');
    fs.appendFileSync(appPath, `\n/* ── ${item.filename} ── */\n` + item.output.clientJS + '\n');

    const emptyVault = `/* Luxaura Vault: ${item.name} — no vault block */`;
    if (item.output.vaultJS && !item.output.vaultJS.startsWith(emptyVault)) {
      fs.writeFileSync(path.join(vaultDir, `${item.name}.js`), item.output.vaultJS);
    }

    if (item.output.paintCSS && item.output.paintCSS.trim()) {
      const cssPath = path.join(publicDir, 'paint.css');
      const existing = fs.readFileSync(cssPath, 'utf8');
      const marker = `/* Luxaura Paint: ${item.name} */`;
      if (!existing.includes(marker)) {
        fs.appendFileSync(cssPath, '\n' + item.output.paintCSS + '\n');
      }
    }

    if (isEntryLuxFile(rootDir, item.filePath)) {
      const htmlFile = item.name === 'index' ? 'index.html' : `${item.name}.html`;
      const staticHTML = renderStaticEntryComponent(item.name, registry);
      fs.writeFileSync(
        path.join(publicDir, htmlFile),
        injectStageHTML(htmlShellForComponent(item.name, item.name), item.name, staticHTML)
      );
    }
  }

  // Ensure an index.html exists for the best available app entry.
  const indexHtml = path.join(publicDir, 'index.html');
  if (!fs.existsSync(indexHtml) && built.length > 0) {
    const entry = pickDefaultEntry(rootDir, files);
    if (entry) {
      const entryName = path.basename(entry, '.lux');
      fs.writeFileSync(
        indexHtml,
        injectStageHTML(
          htmlShellForComponent(entryName, entryName),
          entryName,
          renderStaticEntryComponent(entryName, registry)
        )
      );
      L.info(`Created index.html for "${entryName}".`);
    }
  }

  return { count: built.length, errors };
}

async function buildFile(filePath, rootDir, opts) {
  opts = opts || {};
  const source   = fs.readFileSync(filePath, 'utf8');
  const filename = path.basename(filePath);
  const name     = filename.replace('.lux', '');

  // Parse
  let ast;
  try {
    ast = new LuxParser(source, filename).parse();
  } catch(e) {
    throw new Error(`Parse error: ${e.message}`);
  }

  // Compile
  let output;
  try {
    output = new LuxCompiler(ast, { componentName: name }).compile();
  } catch(e) {
    throw new Error(`Compile error: ${e.message}`);
  }

  const publicDir = path.join(rootDir, 'depot', 'public');
  const vaultDir  = path.join(rootDir, 'depot', 'vault');
  fs.mkdirpSync(publicDir);
  fs.mkdirpSync(vaultDir);

  // Client JS — append to app.js bundle
  const appPath = path.join(publicDir, 'app.js');
  if (opts.append) {
    fs.appendFileSync(appPath, `\n/* ── ${filename} ── */\n` + output.clientJS + '\n');
  } else {
    fs.writeFileSync(appPath, output.clientJS);
  }

  // Vault JS — only if it has actual actions
  const emptyVault = `/* Luxaura Vault: ${name} — no vault block */`;
  if (output.vaultJS && !output.vaultJS.startsWith(emptyVault)) {
    fs.writeFileSync(path.join(vaultDir, `${name}.js`), output.vaultJS);
  }

  // Paint CSS — append to paint.css bundle
  if (output.paintCSS && output.paintCSS.trim()) {
    const cssPath = path.join(publicDir, 'paint.css');
    const existing = fs.readFileSync(cssPath, 'utf8');
    const marker = `/* Luxaura Paint: ${name} */`;
    if (!existing.includes(marker)) {
      fs.appendFileSync(cssPath, '\n' + output.paintCSS + '\n');
    }
  }

  // HTML shell — for scene files and root-level app entries.
  if (isEntryLuxFile(rootDir, filePath)) {
    const htmlFile = name === 'index' ? 'index.html' : `${name}.html`;
    fs.writeFileSync(path.join(publicDir, htmlFile), output.html);
  }
}

function countCanvasNodes(node) {
  if (!node) return 0;
  if (node.type === 'Fragment') {
    return (node.children || []).reduce((sum, child) => sum + countCanvasNodes(child), 0);
  }
  if (node.type === 'ForNode' || node.type === 'IfNode') {
    const primary = (node.children || []).reduce((sum, child) => sum + countCanvasNodes(child), 0);
    const alternate = (node.elseChildren || []).reduce((sum, child) => sum + countCanvasNodes(child), 0);
    return primary + alternate;
  }
  const own = node.type === 'WhenHandler' ? 0 : 1;
  return own + (node.children || []).reduce((sum, child) => sum + countCanvasNodes(child), 0);
}

function formatMs(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms.toFixed(2)}ms`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function benchmarkProject(rootDir, opts) {
  opts = opts || {};
  const iterations = Math.max(1, parseInt(opts.iterations || 12, 10));
  const files = allLuxFiles(rootDir);
  if (!files.length) throw new Error('No .lux files found in this project.');

  const samples = files.map(filePath => ({
    filePath,
    filename: path.basename(filePath),
    name: path.basename(filePath, '.lux'),
    source: fs.readFileSync(filePath, 'utf8')
  }));

  let parseTotal = 0;
  let compileTotal = 0;
  let nodeCount = 0;
  let entryCount = 0;
  let clientBytes = 0;
  let paintBytes = 0;
  let htmlBytes = 0;
  let vaultBytes = 0;
  let lastErrors = [];

  for (let i = 0; i < iterations; i++) {
    const parsed = [];
    const loopErrors = [];

    const parseStart = performance.now();
    for (const sample of samples) {
      try {
        const ast = new LuxParser(sample.source, sample.filename).parse();
        parsed.push({ sample, ast });
      } catch (e) {
        loopErrors.push({ file: path.relative(rootDir, sample.filePath), message: e.message });
      }
    }
    parseTotal += performance.now() - parseStart;

    const compileStart = performance.now();
    for (const item of parsed) {
      try {
        const output = new LuxCompiler(item.ast, { componentName: item.sample.name }).compile();
        if (i === iterations - 1) {
          nodeCount += countCanvasNodes(item.ast.canvas);
          if (isEntryLuxFile(rootDir, item.sample.filePath)) entryCount++;
          clientBytes += Buffer.byteLength(output.clientJS || '', 'utf8');
          paintBytes += Buffer.byteLength(output.paintCSS || '', 'utf8');
          htmlBytes += Buffer.byteLength(output.html || '', 'utf8');
          vaultBytes += Buffer.byteLength(output.vaultJS || '', 'utf8');
        }
      } catch (e) {
        loopErrors.push({ file: path.relative(rootDir, item.sample.filePath), message: e.message });
      }
    }
    compileTotal += performance.now() - compileStart;
    lastErrors = loopErrors;
  }

  let forgeMs = null;
  let forgeErrors = [];
  if (opts.forge !== false) {
    const forgeStart = performance.now();
    const result = await buildAll(rootDir, { dev: false });
    forgeMs = performance.now() - forgeStart;
    forgeErrors = result.errors || [];
  }

  return {
    iterations,
    files: samples.length,
    entries: entryCount,
    nodes: nodeCount,
    parseAvgMs: parseTotal / iterations,
    compileAvgMs: compileTotal / iterations,
    totalAvgMs: (parseTotal + compileTotal) / iterations,
    clientBytes,
    paintBytes,
    htmlBytes,
    vaultBytes,
    forgeMs,
    parseCompileErrors: lastErrors,
    forgeErrors
  };
}

// ─── HMR injection ────────────────────────────────────────────────────────────

function injectHMR(rootDir, port) {
  const script = `\n<script id="__lux_hmr__">
(function() {
  function connect() {
    var ws = new WebSocket('ws://localhost:${port}');
    ws.onopen = function() { console.log('[Luxaura] Live reload connected'); };
    ws.onmessage = function(e) {
      var msg = JSON.parse(e.data);
      if (msg.type === 'hmr') {
        console.log('[Luxaura] Reloading — changed:', msg.file);
        location.reload();
      }
    };
    ws.onclose = function() {
      console.log('[Luxaura] Live reload disconnected. Reconnecting in 2s...');
      setTimeout(connect, 2000);
    };
  }
  connect();
})();
</script>`;

  const publicDir = path.join(rootDir, 'depot', 'public');
  if (!fs.existsSync(publicDir)) return;

  const htmlFiles = fs.readdirSync(publicDir).filter(file => file.endsWith('.html'));
  htmlFiles.forEach(file => {
    const htmlPath = path.join(publicDir, file);
    let html = fs.readFileSync(htmlPath, 'utf8');
    if (html.includes('__lux_hmr__')) return;
    html = html.replace('</body>', script + '\n</body>');
    fs.writeFileSync(htmlPath, html);
  });
}

// ─── Hot Restart keyboard handler ─────────────────────────────────────────────

function setupKeyboard(onRestart, onQuit) {
  if (!process.stdin.isTTY) return;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', key => {
    if (key === 'r' || key === 'R') onRestart();
    if (key === 'q' || key === 'Q' || key === '\u0003' /* Ctrl+C */) onQuit();
  });
}

// ─── Command: release ─────────────────────────────────────────────────────────

program
  .command('release <n>')
  .description('Bootstrap a new Luxaura project')
  .action(async name => {
    L.banner();
    const dir = path.resolve(process.cwd(), name);
    if (fs.existsSync(dir)) { L.err(`"${name}" already exists.`); process.exit(1); }

    L.log(`Releasing: ${chalk.white(name)}`);

    // Create folder structure
    ['scenes','craft','craft/Ribbon','services','media','depot/public','depot/vault']
      .forEach(d => fs.mkdirpSync(path.join(dir, d)));

    // luxaura.config
    fs.writeFileSync(path.join(dir, 'luxaura.config'), [
      `# Luxaura Configuration`,
      `identity.name:    ${name}`,
      `identity.version: 1.0.0`,
      `theme: dark`,
      `mode:  full`,
      `port:  3000`,
    ].join('\n') + '\n');

    // package.json
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name, version: '1.0.0',
      description: `${name} — built with Luxaura`,
      scripts: { ignite: 'luxaura ignite', forge: 'luxaura forge', benchmark: 'luxaura benchmark' },
      dependencies: { luxaura: `^${VERSION}` },
    }, null, 2));

    // .gitignore
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\ndepot/\n.DS_Store\n*.log\n');

    // scenes/index.lux
    fs.writeFileSync(path.join(dir, 'scenes', 'index.lux'), buildStartScene(name));

    // craft/Ribbon/Ribbon.lux
    fs.writeFileSync(path.join(dir, 'craft', 'Ribbon', 'Ribbon.lux'), [
      `# Ribbon — Navigation`,
      `receive`,
      `    brand: String = "${name}"`,
      `paint`,
      `    self`,
      `        breathe: 4`,
      `        fill: #0d0d1a`,
      `        glow: whisper`,
      `canvas`,
      `    Ribbon`,
      `        Strip`,
      `            Headline "<<brand>>"`,
    ].join('\n') + '\n');

    // services/index.js
    fs.writeFileSync(path.join(dir, 'services', 'index.js'), [
      `'use strict';`,
      ``,
      `/** Luxaura Vault Service — runs server-side only */`,
      `async function ping() {`,
      `  return { ok: true, ts: new Date().toISOString() };`,
      `}`,
      ``,
      `module.exports = { ping };`,
    ].join('\n') + '\n');

    // Copy UI kit
    const kitSrc = path.join(__dirname, '..', 'ui-kit');
    if (fs.existsSync(path.join(kitSrc, 'luxaura.min.css'))) {
      fs.copySync(path.join(kitSrc, 'luxaura.min.css'), path.join(dir, 'depot', 'public', 'luxaura.min.css'));
      fs.copySync(path.join(kitSrc, 'luxaura.min.js'),  path.join(dir, 'depot', 'public', 'luxaura.min.js'));
    }

    L.ok(`Project "${chalk.white(name)}" released!`);
    L.dim('');
    L.info(`  ${chalk.white('cd ' + name)}`);
    L.info(`  ${chalk.white('luxaura ignite')}   ${chalk.gray('→ start dev server')}`);
    L.info(`  ${chalk.white('luxaura help_me')}  ${chalk.gray('→ all commands')}`);
    L.dim('');
  });

function buildStartScene(name) {
  return [
    `# ${name} — Start Scene`,
    `# Edit freely. Run: luxaura help_me for all commands.`,
    ``,
    `signal`,
    `    message: "Your Luxaura project is alive!"`,
    `    count:   0`,
    ``,
    `paint`,
    `    self`,
    `        fill: #0d0d1a`,
    `        breathe: 8`,
    `    Headline`,
    `        size: titan`,
    `        weight: heavy`,
    `        ink: #ffffff`,
    `    Body`,
    `        size: large`,
    `        ink: #9090b8`,
    `    Trigger`,
    `        curve: pill`,
    `        glow: soft`,
    `        pointer: true`,
    ``,
    `canvas`,
    `    Scene`,
    `        Stack`,
    `            Headline "${name}"`,
    `            Body "<<message>>"`,
    `            Body "Clicked <<count>> times"`,
    `            Trigger "Click me"`,
    `                when click:`,
    `                    count = count + 1`,
  ].join('\n') + '\n';
}

// ─── Command: ignite ──────────────────────────────────────────────────────────

program
  .command('ignite')
  .description('Start dev server with live reload. Press R to hot restart, Q to quit.')
  .option('-p, --port <port>', 'Port number', '3000')
  .action(async opts => {
    L.banner();
    const rootDir = process.cwd();
    const port    = parseInt(opts.port, 10);

    async function startEverything() {
      L.log('Forging scenes and craft...');

      const { count, errors } = await buildAll(rootDir, { dev: true });

      if (errors.length) {
        L.warn(`${errors.length} build error(s):`);
        errors.forEach(e => {
          L.err(`  ${chalk.yellow(e.file)}: ${e.message}`);
        });
      } else {
        L.ok(`Built ${count} file(s) — no errors`);
      }

      return count;
    }

    await startEverything();

    let server = new VaultServer({ port, rootDir });
    try {
      await server.start();
    } catch(e) {
      L.err(e.message); process.exit(1);
    }

    injectHMR(rootDir, port);

    L.ok(`Dev server ignited at ${chalk.white(`http://localhost:${port}`)}`);
    L.divider();
    L.info('Watching root .lux files, /scenes, /craft, /services, and /media for changes...');
    L.info(`Press ${chalk.white('R')} to hot restart  ·  ${chalk.white('Q')} to quit`);
    L.dim('');

    // File watcher
    const watcher = chokidar.watch(
      [
        path.join(rootDir, '*.lux'),
        path.join(rootDir, 'scenes'),
        path.join(rootDir, 'craft'),
        path.join(rootDir, 'services'),
        path.join(rootDir, 'media')
      ],
      { ignoreInitial: true, awaitWriteFinish: { stabilityThreshold: 80 } }
    );

    watcher.on('change', async fp => {
      const rel = path.relative(rootDir, fp);
      L.log(`Changed: ${chalk.yellow(rel)}`);
      try {
        if (fp.endsWith('.lux')) {
          // Rebuild all (to keep bundle consistent)
          await buildAll(rootDir, { dev: true });
          injectHMR(rootDir, port);
          server.loadVaultModules(); // reload vault modules
        } else if (fp.endsWith('.js') && relativeLuxPath(rootDir, fp).startsWith('services/')) {
          server.loadVaultModules();
        }
        server.triggerHMR(rel);
        L.ok('Rebuilt');
      } catch(e) {
        L.err(`Build error: ${e.message}`);
        L.hint(e.stack ? e.stack.split('\n')[1] : '');
      }
    });

    watcher.on('add', async fp => {
      if (!fp.endsWith('.lux')) return;
      L.log(`New file: ${chalk.yellow(path.relative(rootDir, fp))}`);
      try {
        await buildAll(rootDir, { dev: true });
        injectHMR(rootDir, port);
        server.triggerHMR('new-file');
        L.ok('Rebuilt');
      } catch(e) {
        L.err(`Build error: ${e.message}`);
      }
    });

    watcher.on('unlink', async fp => {
      if (!fp.endsWith('.lux')) return;
      L.warn(`Deleted: ${chalk.yellow(path.relative(rootDir, fp))}`);
      await buildAll(rootDir, { dev: true });
      injectHMR(rootDir, port);
      server.triggerHMR('deleted');
    });

    // ── Keyboard handler: R = hot restart, Q = quit ─────────────────────────
    setupKeyboard(
      // R — Hot Restart
      async () => {
        L.dim('');
        L.log(chalk.white('⚡ Hot restart triggered...'));
        try {
          await server.stop();
        } catch(_) {}

        const { count, errors } = await buildAll(rootDir, { dev: true });

        server = new VaultServer({ port, rootDir });
        try {
          await server.start();
        } catch(e) {
          L.err(`Could not restart: ${e.message}`); return;
        }

        injectHMR(rootDir, port);

        if (errors.length) {
          L.warn(`Restarted with ${errors.length} error(s):`);
          errors.forEach(e => L.err(`  ${chalk.yellow(e.file)}: ${e.message}`));
        } else {
          L.ok(`Hot restart complete. ${count} file(s) rebuilt.`);
        }

        server.triggerHMR('hot-restart');
        L.info(`Press ${chalk.white('R')} to hot restart  ·  ${chalk.white('Q')} to quit`);
      },
      // Q — Quit
      async () => {
        L.dim('');
        L.log('Shutting down...');
        watcher.close();
        try { await server.stop(); } catch(_) {}
        L.ok('Goodbye.');
        process.exit(0);
      }
    );
  });

// ─── Command: forge ───────────────────────────────────────────────────────────

program
  .command('forge')
  .description('Build for production → depot/public + depot/vault')
  .action(async () => {
    L.banner();
    const rootDir = process.cwd();
    L.log('Forging production build...');
    const start = Date.now();
    const { count, errors } = await buildAll(rootDir, { dev: false });

    if (errors.length) {
      L.warn(`Build finished with ${errors.length} error(s) in ${Date.now()-start}ms`);
      errors.forEach(e => {
        L.err(`  ${chalk.yellow(e.file)}`);
        L.hint(e.message);
      });
      process.exit(1);
    } else {
      L.ok(`Forged ${count} file(s) in ${Date.now()-start}ms — no errors`);
      L.info(`  Public  → ${chalk.white('depot/public/')}`);
      L.info(`  Vault   → ${chalk.white('depot/vault/')}`);
    }
  });

// ─── Command: bring ───────────────────────────────────────────────────────────

program
  .command('benchmark')
  .alias('bench')
  .description('Benchmark parser, compiler, and forge performance for the current project')
  .option('-i, --iterations <n>', 'Number of parse/compile iterations', '12')
  .option('--no-forge', 'Skip the forge timing pass')
  .action(async opts => {
    L.banner();
    const rootDir = process.cwd();
    L.log('Benchmarking Luxaura project...');

    try {
      const result = await benchmarkProject(rootDir, opts);

      if (result.parseCompileErrors.length) {
        L.warn(`${result.parseCompileErrors.length} parse/compile error(s) during benchmark:`);
        result.parseCompileErrors.forEach(e => {
          L.err(`  ${chalk.yellow(e.file)}: ${e.message}`);
        });
      }

      if (result.forgeErrors.length) {
        L.warn(`${result.forgeErrors.length} forge error(s) during benchmark:`);
        result.forgeErrors.forEach(e => {
          L.err(`  ${chalk.yellow(e.file)}: ${e.message}`);
        });
      }

      L.divider();
      L.info(`Files        â†’ ${chalk.white(String(result.files))}`);
      L.info(`Entries      â†’ ${chalk.white(String(result.entries))}`);
      L.info(`Canvas nodes â†’ ${chalk.white(String(result.nodes))}`);
      L.info(`Iterations   â†’ ${chalk.white(String(result.iterations))}`);
      L.divider();
      L.info(`Parse avg    â†’ ${chalk.white(formatMs(result.parseAvgMs))}`);
      L.info(`Compile avg  â†’ ${chalk.white(formatMs(result.compileAvgMs))}`);
      L.info(`Total avg    â†’ ${chalk.white(formatMs(result.totalAvgMs))}`);
      L.info(`Forge        â†’ ${result.forgeMs != null ? chalk.white(formatMs(result.forgeMs)) : chalk.gray('skipped')}`);
      L.divider();
      L.info(`clientJS     â†’ ${chalk.white(formatBytes(result.clientBytes))}`);
      L.info(`paintCSS     â†’ ${chalk.white(formatBytes(result.paintBytes))}`);
      L.info(`html shells  â†’ ${chalk.white(formatBytes(result.htmlBytes))}`);
      L.info(`vaultJS      â†’ ${chalk.white(formatBytes(result.vaultBytes))}`);

      if (!result.parseCompileErrors.length && !result.forgeErrors.length) {
        L.ok('Benchmark completed without errors.');
      } else {
        process.exitCode = 1;
      }
    } catch (e) {
      L.err(`Benchmark failed: ${e.message}`);
      process.exit(1);
    }
  });

program
  .command('bring <lib>')
  .description('Install an npm library and integrate it into the build')
  .action(lib => {
    L.banner();
    L.log(`Bringing in: ${chalk.yellow(lib)}`);
    try {
      execSync(`npm install ${lib}`, { stdio: 'inherit', cwd: process.cwd() });
      L.ok(`${lib} installed. Use its classes via the class: prop in canvas nodes.`);
    } catch(e) {
      L.err(`npm install failed: ${e.message}`);
    }
  });

// ─── Command: component ───────────────────────────────────────────────────────

program
  .command('component <n>')
  .description('Scaffold a component folder in /craft/<n>/')
  .action(name => {
    L.banner();
    const rootDir  = process.cwd();
    const compDir  = path.join(rootDir, 'craft', name);
    if (fs.existsSync(compDir)) { L.warn(`craft/${name}/ already exists.`); return; }

    fs.mkdirpSync(compDir);

    fs.writeFileSync(path.join(compDir, `${name}.lux`), [
      `# ${name} Component`,
      ``,
      `receive`,
      `    label: String = "I'm ${name} component !!"`,
      ``,
      `signal`,
      `    active: false`,
      ``,
      `paint`,
      `    self`,
      `        breathe: 8`,
      `        fill: #0d0d1a`,
      `        glow: soft`,
      `        curve: round`,
      `    Headline`,
      `        size: titan`,
      `        weight: heavy`,
      `        ink: #ffffff`,
      `    Body`,
      `        size: large`,
      `        ink: #9090b8`,
      ``,
      `canvas`,
      `    Frame`,
      `        Stack`,
      `            Headline "<<label>>"`,
      `            Body "I live in craft/${name}/${name}.lux"`,
      `            Mark "Luxaura Component"`,
    ].join('\n') + '\n');

    fs.writeFileSync(path.join(compDir, `${name}.paint.css`),
      `/* ${name} — component-scoped paint */\n.lux-scene-${name.toLowerCase()} {\n  /* add styles here */\n}\n`);

    fs.writeFileSync(path.join(compDir, 'index.js'),
      `'use strict';\nmodule.exports = { name: '${name}', version: '1.0.0' };\n`);

    L.ok(`Component "${chalk.white(name)}" created at ${chalk.white(`craft/${name}/`)}`);
    L.info(`  ${chalk.white(`craft/${name}/${name}.lux`)}        ← canvas`);
    L.info(`  ${chalk.white(`craft/${name}/${name}.paint.css`)}  ← scoped styles`);
    L.info(`  ${chalk.white(`craft/${name}/index.js`)}           ← JS bridge`);
    L.info(`  Use in scenes: ${chalk.white(`${name} label:"Your text here"`)} `);
  });

// ─── Command: service ─────────────────────────────────────────────────────────

program
  .command('service <n>')
  .description('Create a vault service in /services/ (server-only)')
  .action(name => {
    L.banner();
    const servicesDir = path.join(process.cwd(), 'services');
    fs.mkdirpSync(servicesDir);
    const fp = path.join(servicesDir, `${name}.service.js`);
    if (fs.existsSync(fp)) { L.warn(`services/${name}.service.js already exists.`); return; }

    fs.writeFileSync(fp, [
      `'use strict';`,
      `/**`,
      ` * ${name} Service — Luxaura Vault`,
      ` * This file runs server-side ONLY. Never reaches the browser.`,
      ` * Call actions from .lux vault blocks: await vault.get${name}(id)`,
      ` */`,
      ``,
      `async function get${name}(id) {`,
      `  // TODO: implement`,
      `  return { id, name: '${name}' };`,
      `}`,
      ``,
      `async function create${name}(data) {`,
      `  // TODO: implement`,
      `  return { ok: true, data };`,
      `}`,
      ``,
      `module.exports = { get${name}, create${name} };`,
    ].join('\n') + '\n');

    L.ok(`Service "${chalk.white(name)}" → ${chalk.white(`services/${name}.service.js`)}`);
    L.info(`Call from .lux: ${chalk.white(`await vault.get${name}(id)`)}`);
  });

// ─── Command: module ──────────────────────────────────────────────────────────

program
  .command('module <n>')
  .description('Create a shared module in /craft/<n>/')
  .action(name => {
    L.banner();
    const rootDir = process.cwd();
    const modDir  = path.join(rootDir, 'craft', name);
    if (fs.existsSync(modDir)) { L.warn(`craft/${name}/ already exists.`); return; }

    fs.mkdirpSync(modDir);

    fs.writeFileSync(path.join(modDir, `${name}.lux`), [
      `# ${name} — Shared Module`,
      ``,
      `receive`,
      `    title: String = "${name}"`,
      ``,
      `signal`,
      `    ready: true`,
      ``,
      `paint`,
      `    self`,
      `        breathe: 6`,
      `        fill: #1a1a2e`,
      `        curve: smooth`,
      ``,
      `canvas`,
      `    Frame`,
      `        Stack`,
      `            Headline "<<title>>"`,
      `            Body "Shared module — compose me anywhere."`,
    ].join('\n') + '\n');

    fs.writeFileSync(path.join(modDir, `${name}.utils.js`), [
      `'use strict';`,
      `function format${name}(data) { return { ...data, module: '${name}' }; }`,
      `module.exports = { format${name} };`,
    ].join('\n') + '\n');

    L.ok(`Module "${chalk.white(name)}" → ${chalk.white(`craft/${name}/`)}`);
  });

// ─── Command: polish ──────────────────────────────────────────────────────────

program
  .command('polish')
  .description('Auto-format all .lux files')
  .action(() => {
    L.banner();
    const rootDir = process.cwd();
    const files   = allLuxFiles(rootDir);
    let fixed     = 0;

    files.forEach(fp => {
      try {
        const src  = fs.readFileSync(fp, 'utf8');
        const fmtd = formatLux(src);
        if (fmtd !== src) { fs.writeFileSync(fp, fmtd); L.log(`Polished: ${path.relative(rootDir, fp)}`); fixed++; }
      } catch(e) {
        L.warn(`Could not polish ${path.relative(rootDir, fp)}: ${e.message}`);
      }
    });

    L.ok(`Polished ${fixed}/${files.length} file(s).`);
  });

function formatLux(source) {
  const BLOCKS = ['receive','signal','vault','paint','canvas'];
  const lines  = source.split('\n');
  const out    = [];
  let inBlock  = false;

  for (let i = 0; i < lines.length; i++) {
    const raw     = lines[i];
    const trimmed = raw.trim();

    if (!trimmed)                { out.push(''); continue; }
    if (trimmed.startsWith('#')) { out.push(trimmed); continue; }

    if (BLOCKS.includes(trimmed)) {
      if (i > 0 && out[out.length - 1] !== '') out.push('');
      out.push(trimmed);
      inBlock = true;
      continue;
    }

    if (inBlock) {
      const spaces = raw.match(/^(\s*)/)[1].replace(/\t/g, '    ');
      const level  = Math.round(spaces.length / 4);
      out.push('    '.repeat(Math.max(1, level)) + trimmed);
    } else {
      out.push(raw);
    }
  }

  return out.join('\n').trimEnd() + '\n';
}

// ─── Command: shield ──────────────────────────────────────────────────────────

program
  .command('shield')
  .description('Scan for XSS, SQL injection, and vault leak vulnerabilities')
  .action(() => {
    L.banner();
    const rootDir = process.cwd();
    const files   = allLuxFiles(rootDir);
    let issues    = 0;

    const CHECKS = [
      { re: /innerHTML\s*=/g,              msg: 'Unsafe innerHTML assignment (XSS risk)' },
      { re: /document\.write\s*\(/g,       msg: 'document.write() usage (XSS risk)' },
      { re: /\beval\s*\(/g,                msg: 'eval() usage (code injection risk)' },
      { re: /db\.query\s*\(`[^`]*\$\{/g,  msg: 'SQL injection risk: template literal in query' },
      { re: /db\.query\s*\("[^"]*"\s*\+/g, msg: 'SQL injection risk: string concat in query' },
      { re: /process\.env\.(DB_PASSWORD|SECRET|API_KEY|TOKEN)/gi, msg: 'Sensitive env var — confirm it is in vault block only' },
    ];

    files.forEach(fp => {
      const src  = fs.readFileSync(fp, 'utf8');
      const rel  = path.relative(rootDir, fp);
      CHECKS.forEach(({ re, msg }) => {
        if (re.test(src)) { L.warn(`${rel}: ${msg}`); issues++; }
      });
      // Vault leak: db access outside vault block
      if (!src.match(/^vault$/m) && /db\.(query|insert|update)/.test(src)) {
        L.err(`${rel}: db access detected outside vault block — may leak to browser!`);
        issues++;
      }
    });

    L.divider();
    if (issues === 0) L.ok(`Shield clear. ${files.length} file(s) scanned, 0 issues.`);
    else              L.warn(`${issues} issue(s) found across ${files.length} file(s). Fix before deploying.`);
  });

// ─── Command: help_me ─────────────────────────────────────────────────────────

program
  .command('help_me')
  .description('Full interactive CLI guide')
  .action(() => {
    L.banner();

    const h = (t) => console.log(chalk.hex('#6c63ff').bold(`  ${t}`));
    const c = (cmd, desc) => console.log(`    ${chalk.white(cmd.padEnd(36))} ${chalk.gray(desc)}`);
    const n = (name, desc) => console.log(`    ${chalk.hex('#a8a3ff')(name.padEnd(14))} ${chalk.gray(desc)}`);
    const t = (tok, desc)  => console.log(`    ${chalk.hex('#6c63ff')(tok.padEnd(22))} ${chalk.gray(desc)}`);
    const br = () => console.log('');

    h('PROJECT'); br();
    c('luxaura release <n>',    'Bootstrap a new project');
    br();
    h('DEVELOPMENT'); br();
    c('luxaura ignite',         'Start dev server + live reload');
    c('luxaura ignite -p 8080', 'Custom port');
    c('  → Press R',            'Hot restart (full rebuild + reload browsers)');
    c('  → Press Q',            'Quit');
    c('luxaura forge',          'Production build → depot/public + depot/vault');
    c('luxaura benchmark',      'Profile parser, compiler, and forge timings');
    br();
    h('SCAFFOLDING'); br();
    c('luxaura component <n>',  'Create a component → craft/<n>/');
    c('luxaura service <n>',    'Create a vault service → services/');
    c('luxaura module <n>',     'Create a shared module → craft/<n>/');
    br();
    h('QUALITY'); br();
    c('luxaura bring <lib>',    'Install an npm library');
    c('luxaura polish',         'Auto-format all .lux files');
    c('luxaura shield',         'Security scan (XSS, SQL, vault leaks)');
    br();

    h('.LUX BLOCKS'); br();
    n('receive',  'External inputs (from parent)');
    n('signal',   'Reactive state — changes trigger re-render');
    n('vault',    'Server-only logic — NEVER sent to browser');
    n('paint',    'Styling using Luxaura paint tokens');
    n('canvas',   'UI composition tree');
    br();

    h('CANVAS NODES'); br();
    n('Frame',    'Generic block div');
    n('Strip',    'Horizontal flex row');
    n('Stack',    'Vertical flex column');
    n('Mosaic',   'Auto-responsive grid');
    n('Scene',    'Max-width centered wrapper');
    n('Ribbon',   'Top nav bar (<nav>)');
    n('Drawer',   'Side panel (<aside>)');
    n('Anchor',   'Footer (<footer>)');
    n('Headline', 'Auto h1–h6 by nesting depth');
    n('Body',     'Paragraph text (<p>)');
    n('Picture',  'Responsive image (<img>)');
    n('Trigger',  'Button (<button>)');
    n('Field',    'Input (<input>)');
    n('Vessel',   'Form (<form>)');
    n('Toggle',   'Checkbox (<input type=checkbox>)');
    n('Plate',    'Card surface');
    n('Mark',     'Badge / tag');
    n('Roster',   'List (<ul>)');
    n('Entry',    'List item (<li>)');
    n('Splitter', 'Horizontal rule (<hr>)');
    br();

    h('PAINT TOKENS'); br();
    t('breathe: 4',   'padding: 16px  (n × 4px)');
    t('push: 4',      'margin: 16px');
    t('gap: 4',       'gap: 16px');
    t('glow: soft',   'box-shadow  (whisper/soft/loud/neon)');
    t('curve: round', 'border-radius  (none/gentle/smooth/round/pill)');
    t('ink: #fff',    'color');
    t('fill: #000',   'background');
    t('size: titan',  'font-size  (tiny/small/base/large/xlarge/huge/titan/mega)');
    t('weight: heavy','font-weight  (feather/light/normal/firm/strong/heavy)');
    t('pointer: true','cursor: pointer');
    br();

    h('SYNTAX'); br();
    console.log(chalk.gray('    Binding:  ') + chalk.white('Headline "Hello <<name>>"'));
    console.log(chalk.gray('    Event:    ') + chalk.white('when click:'));
    console.log(chalk.gray('    Import:   ') + chalk.white('pull db from "luxaura/db"'));
    console.log(chalk.gray('    Action:   ') + chalk.white('action myFn(params):'));
    br();
  });

// ─── Boot ─────────────────────────────────────────────────────────────────────

program
  .name('luxaura')
  .version(VERSION, '-v, --version', 'Show Luxaura version')
  .description('Luxaura — The Intent-Driven Full-Stack Web Framework');

program.parse(process.argv);




