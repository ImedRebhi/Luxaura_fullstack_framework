'use strict';

/**
 * Luxaura Compiler v3 – with loops, conditionals, and robust signal wrapping
 *
 * Fixes:
 *  - All signal names (count, name, users, etc.) are wrapped with ctx.get() in expressions.
 *  - Inline conditionals (<<if ... : ... else: ...>>) are transformed to ternaries.
 *  - Inside loops, the loop variable is used directly, not ctx.get().
 *  - Safe array check: Array.isArray(...) || [] before map.
 */

// ─── Debug ────────────────────────────────────────────────────────────────────
const DEBUG = process.env.LUX_DEBUG === 'true';
function log(...args) { if (DEBUG) console.log('[LuxCompiler]', ...args); }

// ─── Paint token resolver (unchanged) ─────────────────────────────────────────
const PAINT = {
  breathe:  v => `padding: ${typeof v === 'number' ? v * 4 + 'px' : v};`,
  push:     v => `margin: ${typeof v === 'number' ? v * 4 + 'px' : v};`,
  gap:      v => `gap: ${typeof v === 'number' ? v * 4 + 'px' : v};`,
  wide:     v => `width: ${typeof v === 'number' ? v + 'px' : v};`,
  tall:     v => `height: ${typeof v === 'number' ? v + 'px' : v};`,
  ink:      v => `color: ${v};`,
  fill:     v => `background: ${v};`,
  pointer:  v => `cursor: ${v === true ? 'pointer' : v};`,
  layer:    v => `z-index: ${v};`,
  show:     v => `display: ${v};`,
  flex:     v => `flex: ${v};`,
  align:    v => `align-items: ${v};`,
  justify:  v => `justify-content: ${v};`,
  overflow: v => `overflow: ${v};`,
  opacity:  v => `opacity: ${v};`,
  border:   v => `border: ${v};`,
  wrap:     v => `flex-wrap: ${v};`,
  flow:     v => `flex-direction: ${v};`,
  size: {
    tiny:   'font-size: 0.65rem;',
    small:  'font-size: 0.8rem;',
    base:   'font-size: 1rem;',
    large:  'font-size: 1.25rem;',
    xlarge: 'font-size: 1.5rem;',
    huge:   'font-size: 2rem;',
    titan:  'font-size: 3rem;',
    mega:   'font-size: 4rem;',
  },
  weight: {
    feather: 'font-weight: 100;',
    light:   'font-weight: 300;',
    normal:  'font-weight: 400;',
    firm:    'font-weight: 500;',
    strong:  'font-weight: 700;',
    heavy:   'font-weight: 900;',
  },
  curve: {
    none:   'border-radius: 0;',
    gentle: 'border-radius: 4px;',
    smooth: 'border-radius: 8px;',
    round:  'border-radius: 16px;',
    pill:   'border-radius: 9999px;',
  },
  glow: {
    none:    'box-shadow: none;',
    whisper: 'box-shadow: 0 2px 10px rgba(0,0,0,0.07);',
    soft:    'box-shadow: 0 4px 20px rgba(0,0,0,0.11);',
    loud:    'box-shadow: 0 8px 32px rgba(0,0,0,0.22);',
    neon:    'box-shadow: 0 0 28px rgba(108,99,255,0.5);',
  },
};

function resolvePaintProp(key, val) {
  const h = PAINT[key];
  if (!h) return `${camelKebab(key)}: ${val};`;
  if (typeof h === 'function') return h(val);
  if (typeof h === 'object')   return h[val] || `${camelKebab(key)}: ${val};`;
  return `${camelKebab(key)}: ${val};`;
}

function camelKebab(s) {
  return s.replace(/([A-Z])/g, m => '-' + m.toLowerCase());
}

// ─── Node maps (unchanged) ────────────────────────────────────────────────────
const NODE_TAG = {
  Frame:'div', Strip:'div', Stack:'div', Mosaic:'div', Scene:'div',
  Ribbon:'nav', Drawer:'aside', Anchor:'footer', Crown:'header', Chapter:'section',
  Headline:'h1', Body:'p', Picture:'img', Glyph:'span', Mark:'span', Plate:'div',
  Trigger:'button', Field:'input', Vessel:'form', Toggle:'input', Pathway:'a',
  Grid:'table', Roster:'ul', Entry:'li', Curtain:'div', Popup:'div',
  Splitter:'hr', Snippet:'code', Block:'pre', Span:'span',
};

const NODE_CLASS = {
  Frame:'lux-frame', Strip:'lux-strip', Stack:'lux-stack', Mosaic:'lux-mosaic', Scene:'lux-scene',
  Ribbon:'lux-ribbon', Drawer:'lux-drawer', Anchor:'lux-anchor', Crown:'lux-crown', Chapter:'lux-chapter',
  Headline:'lux-headline', Body:'lux-body', Picture:'lux-picture', Glyph:'lux-glyph', Mark:'lux-mark', Plate:'lux-plate',
  Trigger:'lux-trigger', Field:'lux-field', Vessel:'lux-vessel', Toggle:'lux-toggle', Pathway:'lux-pathway',
  Grid:'lux-grid', Roster:'lux-roster', Entry:'lux-entry', Curtain:'lux-curtain', Popup:'lux-popup',
  Splitter:'lux-splitter', Snippet:'lux-snippet', Block:'lux-block',
};

function isBuiltInNode(name) {
  return Object.prototype.hasOwnProperty.call(NODE_TAG, name);
}

// ─── Compiler ─────────────────────────────────────────────────────────────────
class LuxCompiler {
  constructor(ast, options) {
    this.ast   = ast;
    this.name  = (options && options.componentName) || this._inferName(ast.filename);
    this.debug = (options && options.debug) || process.env.LUX_DEBUG === 'true';
    log('Compiler created for', this.name);
  }

  _log(...args) { if (this.debug) console.log('[LuxCompiler]', ...args); }
  _warn(...args) { if (this.debug) console.warn('[LuxCompiler WARN]', ...args); }

  _inferName(filename) {
    return (filename || 'App').replace(/\.lux$/, '').replace(/[^a-zA-Z0-9]/g, '') || 'App';
  }

  compile() {
    log('Compiling', this.name);
    const out = {
      clientJS: this._clientJS(),
      vaultJS:  this._vaultJS(),
      paintCSS: this._paintCSS(),
      html:     this._htmlShell(),
    };
    log('Done —', {
      clientJS: out.clientJS.length + ' bytes',
      vaultJS:  out.vaultJS.length  + ' bytes',
      paintCSS: out.paintCSS.length + ' bytes',
    });
    return out;
  }

  // ── clientJS ──────────────────────────────────────────────────────────────
  _clientJS() {
    const signals   = this._signalsObj();
    const inputs    = this._inputsList();
    const inputDefaults = this._inputDefaultsObj();
    const renderFn  = this._renderFn();
    const mountedFn = this._mountedFn();

    return [
      `/* Luxaura Component: ${this.name} | Generated by Luxaura Compiler v3 */`,
      `(function(__Lux__) {`,
      `  'use strict';`,
      `  __Lux__.define('${this.name}', {`,
      `    inputs:  [${inputs}],`,
      `    inputDefaults: ${inputDefaults},`,
      `    signals: ${signals},`,
      `    render:  function(ctx) {`,
      `      return (`,
      renderFn,
      `      );`,
      `    },`,
      `    mounted: function(el, ctx) {`,
      mountedFn,
      `    }`,
      `  });`,
      `})(window.__Lux__);`,
    ].join('\n');
  }

  _signalsObj() {
    if (!this.ast.signal.length) return '{}';
    const obj = {};
    this.ast.signal.forEach(s => { obj[s.name] = s.value; });
    return JSON.stringify(obj, null, 2)
      .split('\n')
      .map((l, i) => i === 0 ? l : '    ' + l)
      .join('\n');
  }

  _inputsList() {
    return this.ast.receive.map(r => `'${r.name}'`).join(', ');
  }

  _inputDefaultsObj() {
    const defaults = {};
    this.ast.receive.forEach(r => {
      if (r.defaultValue !== undefined) defaults[r.name] = r.defaultValue;
    });
    return JSON.stringify(defaults, null, 2)
      .split('\n')
      .map((l, i) => i === 0 ? l : '    ' + l)
      .join('\n');
  }

  // ── render ────────────────────────────────────────────────────────────────
  _renderFn() {
    if (!this.ast.canvas) return `      ''`;
    return `      ${this._renderNode(this.ast.canvas, 0, null, '0')}`;
  }

  // _renderNode passes loopVar down to children.
  _renderNode(node, depth, loopVar, nodeKey) {
    if (!node) return "''";
    if (node.type === 'Fragment') {
      return this._renderLoopBody(node.children || [], loopVar, nodeKey);
    }

    // ForNode (loop)
    if (node.type === 'ForNode') {
      return this._renderForNode(node, depth);
    }
    // IfNode (conditional)
    if (node.type === 'IfNode') {
      return this._renderIfNode(node, depth, loopVar);
    }

    // Regular node
    if (node.type === 'WhenHandler') return "''";
    if (!isBuiltInNode(node.name)) {
      return this._renderCustomComponent(node, loopVar, nodeKey);
    }

    let tag = NODE_TAG[node.name] || 'div';
    const cls = NODE_CLASS[node.name] || '';

    if (node.name === 'Field' && node.props && node.props.kind === 'textarea') {
      tag = 'textarea';
    }

    // Self-closing tags
    if (tag === 'input' || tag === 'img' || tag === 'hr') {
      return `(${this._buildAttrsExpr(node, cls, tag, depth === 0, nodeKey)})`;
    }

    // Headline: depth-aware heading level h1–h6
    const actualTag = node.name === 'Headline' ? `h${Math.min(depth + 1, 6)}` : tag;

    const openTag  = this._buildAttrsExpr(node, cls, actualTag, depth === 0, nodeKey);
    const content  = this._buildContentExpr(node, loopVar);
    const closeTag = `'</${actualTag}>'`;

    const children = (node.children || [])
      .filter(c => c.type !== 'WhenHandler')
      .map((c, index) => this._renderNode(c, depth + 1, loopVar, `${nodeKey}.${index}`));

    const parts = [openTag, content, ...children, closeTag].filter(p => p && p !== "''");
    return parts.length ? parts.join(' + ') : "''";
  }

  _buildAttrsExpr(node, cls, tag, isRoot, nodeKey) {
    const classNames = [];
    if (cls) classNames.push(cls);
    if (isRoot) classNames.push(`lux-scene-${this.name.toLowerCase()}`);
    if (node.props && node.props.class) classNames.push(node.props.class);

    const attrs = [`'class="${classNames.join(' ')}"'`, `'data-lux="' + ctx._uid + '"'`, `'data-lux-key="${nodeKey}"'`];

    if (node.name === 'Picture') {
      attrs.push("'decoding=\"async\"'");
      if (node.props && node.props.src) attrs.push(`' src="${node.props.src}"'`);
      if (node.props && node.props.alt) attrs.push(`' alt="${node.props.alt}"'`);
      if (node.props && node.props.loading) attrs.push(`' loading="${node.props.loading}"'`);
      if (node.props && node.props.fetchpriority) attrs.push(`' fetchpriority="${node.props.fetchpriority}"'`);
    }
    if (node.name === 'Field') {
      const fieldKind = (node.props && node.props.kind) || 'text';
      if (tag === 'input') attrs.push(`'type="${fieldKind}"'`);
      if (node.props && (node.props.hint || node.props.placeholder)) {
        attrs.push(`'placeholder="${node.props.hint || node.props.placeholder}"'`);
      }
      if (node.props && node.props.bind) attrs.push(`'data-lux-bind="${node.props.bind}"'`);
    }
    if (node.name === 'Toggle') {
      attrs.push("'type=\"checkbox\"'");
    }
    if (node.name === 'Pathway' && node.props && node.props.to) {
      attrs.push(`'href="${node.props.to}"'`);
    }
    if (node.props && node.props.action) {
      attrs.push(`'data-lux-action="${node.props.action}"'`);
    }
    this._buildExtraAttrExprs(node, null).forEach(attr => attrs.push(attr));

    return `'<${tag} ' + ${attrs.join(" + ' ' + ")} + '>'`;
  }

  _buildExtraAttrExprs(node, loopVar) {
    const props = node.props || {};
    const reserved = new Set(['class', 'action', 'src', 'alt', 'kind', 'hint', 'placeholder', 'bind', 'to']);
    return Object.entries(props)
      .filter(([key]) => !reserved.has(key))
      .map(([key, value]) => this._attributeExpr(key, value, loopVar));
  }

  _attributeExpr(name, value, loopVar) {
    if (value && typeof value === 'object' && value.binding) {
      return `'${name}=\"' + String(${this._wrapExpression(value.binding, loopVar)}) + '\"'`;
    }
    if (typeof value === 'boolean') {
      return value ? `'${name}="${name}"'` : "''";
    }
    return `'${name}="${String(value).replace(/\\/g, '\\\\').replace(/"/g, '&quot;')}"'`;
  }

  _renderCustomComponent(node, loopVar, nodeKey) {
    const propsExpr = this._buildComponentPropsExpr(node, loopVar);
    return `__Lux__.renderComponent('${node.name}', ${propsExpr}, ctx, '${nodeKey}')`;
  }

  _buildComponentPropsExpr(node, loopVar) {
    const entries = [];
    const props = node.props || {};

    Object.entries(props).forEach(([key, value]) => {
      entries.push(`'${key}': ${this._serializeComponentProp(value, loopVar)}`);
    });

    if (node.binding && !Object.prototype.hasOwnProperty.call(props, 'label')) {
      entries.push(`'label': ${this._serializeComponentProp({ binding: node.binding }, loopVar)}`);
    } else if (node.template && !Object.prototype.hasOwnProperty.call(props, 'label')) {
      entries.push(`'label': ${this._serializeTemplateForProp(node.template, loopVar)}`);
    } else if (node.text && !Object.prototype.hasOwnProperty.call(props, 'label')) {
      entries.push(`'label': ${this._serializeComponentProp(node.text, loopVar)}`);
    }

    return `{ ${entries.join(', ')} }`;
  }

  _serializeComponentProp(value, loopVar) {
    if (value && typeof value === 'object' && value.binding) {
      return `String(${this._wrapExpression(value.binding, loopVar)})`;
    }
    if (typeof value === 'string') {
      return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    if (value === null) return 'null';
    return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  }

  _serializeTemplateForProp(template, loopVar) {
    if (loopVar) return this._templateToLiteral(template, loopVar);
    return `String(${this._interpolateTemplate(template)})`;
  }

  // ─── Content generation ───────────────────────────────────────────────────
  _buildContentExpr(node, loopVar) {
    if (node.binding) {
      const binding = node.binding;
      // If we are inside a loop and this binding is the loop variable itself (or a property of it)
      if (loopVar && (binding === loopVar || binding.startsWith(loopVar + '.'))) {
        // Inside a loop: return the variable directly (String conversion for safety)
        return `String(${binding})`;
      } else {
        // Normal signal: wrap with ctx.get()
        return `String(${this._wrapExpression(binding, loopVar)})`;
      }
    }
    if (node.template) {
      if (loopVar) {
        // Inside a loop: produce a template literal with `${...}`
        return this._templateToLiteral(node.template, loopVar);
      } else {
        // Outside a loop: use concatenated ctx.get
        return this._interpolateTemplate(node.template);
      }
    }
    if (node.text) {
      // Plain text: string literal
      return `'${node.text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
    }
    return "''";
  }

  // Convert a template string to a template literal, handling <<...>> placeholders.
  _templateToLiteral(template, loopVar) {
    let result = template;
    result = result.replace(/<<([^>]+)>>/g, (match, expr) => {
      // Check for inline conditional first
      const conditional = this._parseConditional(expr, loopVar);
      if (conditional) {
        // Embed the ternary as ${(cond ? true : false)}
        return '${' + conditional + '}';
      }
      if (loopVar && (expr === loopVar || expr.startsWith(loopVar + '.'))) {
        // Simple loop variable -> ${var}
        return '${' + expr + '}';
      } else {
        // Signal -> ${ctx.get('...')}
        return '${ctx.get(\'' + expr + '\')}';
      }
    });
    // Escape backticks
    result = result.replace(/`/g, '\\`');
    return '`' + result + '`';
  }

  // Parse Luxaura inline conditional: "if cond: true else: false"
  // Now wraps the condition part with ctx.get() for signals
  _parseConditional(expr, loopVar) {
    const m = expr.match(/^if\s+(.+?)\s*:\s*(.+?)\s+else\s*:\s*(.+)$/);
    if (m) {
      const cond = this._wrapExpression(m[1].trim(), loopVar);
      const truePart = m[2].trim();
      const falsePart = m[3].trim();
      return `(${cond} ? ${truePart} : ${falsePart})`;
    }
    return null;
  }

  // Wrap signal names with ctx.get() in an expression, leaving loop variables and keywords intact.
  _wrapExpression(expr, loopVar) {
    if (!expr) return "''";

    const stringLiterals = [];
    const maskedExpr = expr.replace(/"([^"\\]|\\.)*"|'([^'\\]|\\.)*'/g, match => {
      const token = `__LUX_STR_${stringLiterals.length}__`;
      stringLiterals.push(match);
      return token;
    });

    // Standard JS keywords and Luxaura internals that should NOT be wrapped
    const globals = new Set([
      'if', 'else', 'true', 'false', 'null', 'undefined', 'this', 'await', 
      'vault', 'console', 'Math', 'Array', 'isArray', 'filter', 'map', 
      'join', 'length', 'e', 'ctx', 'window', 'Number', 'String', 'Boolean', 'isNaN',
      'parseInt', 'parseFloat', 'parseFloat'
    ]);

    // Use a regex to find all potential variable names
    const wrapped = maskedExpr.replace(/\b([a-zA-Z_]\w*)\b/g, (match, _identifier, offset, fullString) => {
      if (match.startsWith('__LUX_STR_')) return match;
      // 1. Skip if it's a known JS keyword or global
      if (globals.has(match)) return match;

      // 2. Skip if it's the local loop iterator (e.g., 'user' or 'item')
      if (loopVar && (match === loopVar || match.startsWith(loopVar + '.'))) {
        return match;
      }

      // 3. Skip if it's a property access (e.g., the 'name' in 'user.name')
      // Check if the character before the match is a dot
      const isProperty = offset > 0 && fullString[offset - 1] === '.';
      if (isProperty) return match;

      // 4. Wrap as a reactive Signal
      return `ctx.get('${match}')`;
    });

    return wrapped.replace(/__LUX_STR_(\d+)__/g, (_m, index) => stringLiterals[Number(index)]);
  }

  // Original interpolation for non‑loop contexts (concatenation with ctx.get)
  _interpolateTemplate(template) {
    const parts = [];
    let remaining = template;

    while (remaining.length > 0) {
      const start = remaining.indexOf('<<');
      if (start === -1) {
        if (remaining) parts.push(`'${remaining.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`);
        break;
      }
      const end = remaining.indexOf('>>', start + 2);
      if (end === -1) {
        parts.push(`'${remaining.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`);
        break;
      }
      if (start > 0) {
        parts.push(`'${remaining.slice(0, start).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`);
      }

      const expr = remaining.slice(start + 2, end).trim();

      // Handle inline conditionals like <<if count > 5: "High" else: "Normal">>
      const conditional = this._parseConditional(expr, null);
      if (conditional) {
        parts.push(`(${conditional})`);
      } else {
        // Use the robust wrapper to turn count into ctx.get('count')
        parts.push(`String(${this._wrapExpression(expr, null)})`);
      }
      remaining = remaining.slice(end + 2);
    }

    return parts.length ? parts.join(' + ') : "''";
  }

  // ─── Loops ────────────────────────────────────────────────────────────────
  _renderForNode(node, depth) {
    const varName = node.varName;
    const signalName = node.signal;
    this._log(`ForNode: ${varName} in ${signalName}`);

    const childrenHTML = this._renderLoopBody(node.children, varName);
    // Safe: use Array.isArray to guard against non‑array values
    // Also, use a local variable for the array to avoid multiple ctx.get calls
    return `(Array.isArray(ctx.get('${signalName}')) ? ctx.get('${signalName}') : []).map(${varName} => (${childrenHTML})).join('')`;
  }

  // Render a list of nodes as a single string expression for map callback
  _renderLoopBody(nodes, loopVar, baseKey) {
    if (!nodes.length) return "''";
    const parts = nodes
      .filter(c => c.type !== 'WhenHandler')
      .map((c, index) => this._renderNode(c, 0, loopVar, `${baseKey || '0'}.${index}`));
    return parts.join(' + ');
  }

  // ─── Conditionals ──────────────────────────────────────────────────────────
  _renderIfNode(node, depth, loopVar) {
    // Wrap the condition: "count > 10" -> "ctx.get('count') > 10"
    const wrappedCondition = this._wrapExpression(node.condition, loopVar);
    
    // Render the 'if' block content
    const ifHTML = this._renderLoopBody(node.children, loopVar);
    
    // Render the 'else' block content (or empty string)
    const elseHTML = (node.elseChildren && node.elseChildren.length > 0) 
      ? this._renderLoopBody(node.elseChildren, loopVar) 
      : "''";

    this._log(`IfNode Compiled: (${wrappedCondition})`);
    
    // Return a clean JavaScript ternary for the browser
    return `((${wrappedCondition}) ? (${ifHTML}) : (${elseHTML}))`;
  }

  // ─── mounted (unchanged) ─────────────────────────────────────────────────────
  _mountedFn() {
    if (!this.ast.canvas) return '      /* no interactions */';

    const handlers = [];
    this._collectWhen(this.ast.canvas, handlers);

    const hasBindings = this._hasFieldBindings();
    if (!handlers.length && !hasBindings) return '      /* no interactions */';

    const lines = [];

    handlers.forEach(h => {
      const body = this._translateBody(h.body);
      this._log(`when handler "${h.nodeName}.${h.event}":\n${body}`);

      lines.push(`      __Lux__.when(el, '${h.nodeKey}', '${h.event}', async function(ctx, e) {`);
      body.split('\n').forEach(l => {
        if (l.trim()) lines.push(`        ${l.trim()}`);
      });
      lines.push(`      });`);
    });

    if (hasBindings) {
      lines.push(`      __Lux__.bind(el, ctx);`);
    }

    return lines.join('\n');
  }

  _hasFieldBindings() {
    let found = false;
    const check = node => {
      if (!node) return;
      if (node.name === 'Field' && node.props && node.props.bind) found = true;
      (node.children || []).forEach(check);
    };
    check(this.ast.canvas);
    return found;
  }

  // Translates when‑body statements (unchanged)
  _translateBody(body) {
    if (!body || !body.trim()) return '        /* no body */';

    const signalNames = new Set((this.ast.signal || []).map(s => s.name));
    const ctxApis = ['flash', 'nav', 'reach', 'gate', 'stash', 'theme'];

    const wrapSignals = expr => {
      signalNames.forEach(sn => {
        const wrapped = `ctx.get('${sn}')`;
        const placeholder = `\x00${sn}\x00`;
        expr = expr.split(wrapped).join(placeholder);
        expr = expr.replace(new RegExp(`\\b${sn}\\b`, 'g'), wrapped);
        expr = expr.split(placeholder).join(wrapped);
      });
      return expr;
    };

    const lines = body.split('\n').map(l => l.trim()).filter(l => l);

    const result = lines.map(line => {
      let t = line.replace(/\bthis\b/g, 'e.target');
      t = t.replace(/\bvault\b(?!\s*=)/g, 'ctx.vault');
      ctxApis.forEach(api => {
        t = t.replace(new RegExp(`\\b${api}\\b(?!\\s*=)`, 'g'), `ctx.${api}`);
      });

      const assignM = t.match(/^([A-Za-z_$][\w$]*)\s*=\s*(.+)$/);
      if (assignM && signalNames.has(assignM[1])) {
        const sigName = assignM[1];
        const expr    = wrapSignals(assignM[2].trim());
        return `ctx.signal('${sigName}', ${expr});`;
      }

      t = wrapSignals(t);
      if (!t.endsWith(';')) t += ';';
      return t;
    });

    return result.join('\n');
  }

  _collectWhen(node, out, nodeKey) {
    if (!node || !node.children) return;
    const handler = node.children.find(c => c.type === 'WhenHandler');
    if (handler) {
      out.push({ nodeName: node.name, nodeKey: nodeKey || '0', event: handler.event, body: handler.body || '' });
    }
    node.children
      .filter(c => c.type !== 'WhenHandler')
      .forEach((c, index) => this._collectWhen(c, out, `${nodeKey || '0'}.${index}`));
  }

  // ── vaultJS (unchanged) ──────────────────────────────────────────────────────
  _vaultJS() {
    const name = this.name;
    if (!this.ast.vault) {
      return `/* Luxaura Vault: ${name} — no vault block */\n'use strict';\nmodule.exports = {};`;
    }

    const { importLines, actions } = this.ast.vault;

    const functions = actions.map(a => {
      const params = a.params.join(', ');
      const body   = a.body.split('\n').map(l => '  ' + l).join('\n');
      return `async function ${a.name}(${params}) {\n${body}\n}`;
    }).join('\n\n');

    const exports = actions.map(a => `  ${a.name}`).join(',\n');

    const parts = [
      `/* Luxaura Vault: ${name} — server-only, never sent to browser */`,
      `'use strict';`,
    ];
    if (importLines.length) parts.push(importLines.join('\n'));
    if (functions.trim())   parts.push(functions);
    parts.push(`module.exports = {\n${exports || '  /* no actions */'}\n};`);

    return parts.join('\n\n');
  }

  // ── paintCSS (unchanged) ─────────────────────────────────────────────────────
  _paintCSS() {
    if (!this.ast.paint.length) return '';
    const blocks = this.ast.paint.map(rule => {
      const sel   = this._resolveSelector(rule.selector);
      const decls = Object.entries(rule.props)
        .map(([k, v]) => `  ${resolvePaintProp(k, v)}`)
        .join('\n');
      return `${sel} {\n${decls}\n}`;
    });
    return `/* Luxaura Paint: ${this.name} */\n` + blocks.join('\n\n');
  }

  _resolveSelector(sel) {
    const rootSelector = `.lux-scene-${this.name.toLowerCase()}`;
    if (sel === 'self') return rootSelector;

    const builtInNames = Object.keys(NODE_CLASS).sort((a, b) => b.length - a.length);
    const builtIn = builtInNames.find(name => sel === name || sel.startsWith(name + ':'));

    if (builtIn) {
      const suffix = sel.slice(builtIn.length);
      const builtInSelector = `.${NODE_CLASS[builtIn]}${suffix}`;
      return `${rootSelector}${builtInSelector}, ${rootSelector} ${builtInSelector}`;
    }

    return sel;
  }

  // ── HTML shell (unchanged) ───────────────────────────────────────────────────
  _htmlShell() {
    const name = this.name;
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${name}</title>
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
}

module.exports = { LuxCompiler, resolvePaintProp, NODE_TAG, NODE_CLASS, isBuiltInNode };
