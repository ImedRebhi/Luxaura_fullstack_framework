'use strict';

/**
 * Luxaura Parser v3 – with loops, conditionals and else if support
 *
 * Blocks:
 *   receive  — external inputs
 *   signal   — reactive state (triggers re-render on change)
 *   vault    — server-only logic (NEVER sent to browser)
 *   paint    — style rules (smart tokens)
 *   canvas   — UI composition tree
 *
 * Binding:   <<varName>>         solo OR inside mixed text
 * Events:    when <event>:       body stored as raw JS string
 * Imports:   pull x from "pkg"   → const x = require('pkg')
 * Actions:   action fn(params):  body collected and dedented
 *
 * New:
 *   Loops:      for user in users:   (where users is a signal array)
 *   Condition:  if count > 5:        (JavaScript condition using signals)
 *   else:                            (optional)
 *   else if:                         treated as a separate IfNode (creates ternary chain)
 *
 * Debug:
 *   LUX_DEBUG=true luxaura ignite   — env var
 *   new LuxParser(src, file, { debug: true })  — per-instance
 */

const BLOCKS = ['receive', 'signal', 'vault', 'paint', 'canvas'];

class LuxParser {
  constructor(source, filename, options) {
    this.source   = (source || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    this.filename = filename || 'unknown.lux';
    this.lines    = this.source.split('\n');
    this.pos      = 0;
    this.debug    = (options && options.debug) || process.env.LUX_DEBUG === 'true';
    this._log('Parser created for', this.filename, '—', this.lines.length, 'lines');
  }

  // ── debug helpers ──────────────────────────────────────────────────────────
  _log(...args)  { if (this.debug) console.log('[LuxParser]',      ...args); }
  _warn(...args) { if (this.debug) console.warn('[LuxParser WARN]', ...args); }

  // ── parse ──────────────────────────────────────────────────────────────────
  parse() {
    const ast = {
      type:    'LuxFile',
      filename: this.filename,
      receive: [],
      signal:  [],
      vault:   null,
      paint:   [],
      canvas:  null,
    };

    this._log('Starting parse...');

    while (this.pos < this.lines.length) {
      const raw     = this.lines[this.pos];
      const trimmed = raw.trim();

      if (!trimmed || trimmed.startsWith('#')) { this.pos++; continue; }

      const block = BLOCKS.find(b => trimmed === b);
      if (block) {
        this._log(`Block "${block}" at line ${this.pos}`);
        this.pos++;
        const lines = this._collectBlockLines();
        this._log(`Block "${block}" — ${lines.length} lines collected`);
        switch (block) {
          case 'receive': ast.receive = this._parseReceive(lines); break;
          case 'signal':  ast.signal  = this._parseSignal(lines);  break;
          case 'vault':   ast.vault   = this._parseVault(lines);   break;
          case 'paint':   ast.paint   = this._parsePaint(lines);   break;
          case 'canvas':  ast.canvas  = this._parseCanvas(lines);  break;
        }
      } else {
        this._warn('Line outside block (ignored):', trimmed);
        this.pos++;
      }
    }

    this._log('Parse complete —', {
      receive: ast.receive.length,
      signal:  ast.signal.length,
      vault:   ast.vault ? ast.vault.actions.length + ' actions' : 'none',
      paint:   ast.paint.length + ' rules',
      canvas:  ast.canvas ? ast.canvas.name : 'none',
    });

    return ast;
  }

  // ── _collectBlockLines ─────────────────────────────────────────────────────
  _collectBlockLines() {
    const lines = [];
    while (this.pos < this.lines.length) {
      const raw     = this.lines[this.pos];
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) { lines.push(raw); this.pos++; continue; }
      const indent = this._indent(raw);
      if (indent === 0 && BLOCKS.includes(trimmed)) { this._log('Collector hit next block, stopping'); break; }
      if (indent === 0) { this._log('Collector hit unindented non-block, stopping'); break; }
      lines.push(raw);
      this.pos++;
    }
    return lines;
  }

  _indent(line) {
    let n = 0;
    for (const ch of line) {
      if (ch === ' ')       n++;
      else if (ch === '\t') n += 4;
      else break;
    }
    return n;
  }

  // ── receive ────────────────────────────────────────────────────────────────
  _parseReceive(lines) {
    const result = lines
      .map(l => l.trim()).filter(t => t && !t.startsWith('#'))
      .map(t => {
        const m = t.match(/^(\w+)\s*:\s*(\w+)(?:\s*=\s*(.+))?$/);
        if (!m) { this._warn('Bad receive line:', t); return null; }
        return {
          type: 'Receive', name: m[1], dataType: m[2],
          defaultValue: m[3] !== undefined ? this._parseValue(m[3]) : undefined,
        };
      }).filter(Boolean);
    this._log('receive:', result.map(r => r.name).join(', ') || '(none)');
    return result;
  }

  // ── signal ─────────────────────────────────────────────────────────────────
  _parseSignal(lines) {
    const result = lines
      .map(l => l.trim()).filter(t => t && !t.startsWith('#'))
      .map(t => {
        const m = t.match(/^(\w+)\s*:\s*(.+)$/);
        if (!m) { this._warn('Bad signal line:', t); return null; }
        return { type: 'Signal', name: m[1], value: this._parseValue(m[2]) };
      }).filter(Boolean);
    this._log('signals:', result.map(s => `${s.name}=${JSON.stringify(s.value)}`).join(', ') || '(none)');
    return result;
  }

  // ── vault ──────────────────────────────────────────────────────────────────
  _parseVault(lines) {
    const actions     = [];
    const importLines = [];
    let i = 0;

    while (i < lines.length) {
      const raw     = lines[i];
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) { i++; continue; }

      // pull alias from "pkg"
      const pullM = trimmed.match(/^pull\s+(\w+)\s+from\s+["']([^"']+)["']$/);
      if (pullM) {
        const imp = `const ${pullM[1]} = require('${pullM[2]}');`;
        importLines.push(imp);
        this._log('vault import:', imp);
        i++; continue;
      }

      // action name(params):
      const actionM = trimmed.match(/^action\s+(\w+)\s*\(([^)]*)\)\s*:$/);
      if (actionM) {
        const name         = actionM[1];
        const params       = actionM[2].split(',').map(p => p.trim()).filter(Boolean);
        const actionIndent = this._indent(raw);
        const bodyLines    = [];
        i++;

        while (i < lines.length) {
          const bodyRaw     = lines[i];
          const bodyTrimmed = bodyRaw.trim();
          if (!bodyTrimmed) { bodyLines.push(''); i++; continue; }
          if (this._indent(bodyRaw) <= actionIndent) break;
          // Dedent: strip (actionIndent + 4) spaces from the front
          bodyLines.push(bodyRaw.replace(new RegExp(`^\\s{${actionIndent + 4}}`), ''));
          i++;
        }

        const body = bodyLines.join('\n').trimEnd();
        actions.push({ type: 'VaultAction', name, params, body });
        this._log(`vault action "${name}" (${params.length} params, ${body.length} chars)`);
        continue;
      }

      this._warn('Unrecognized vault line:', trimmed);
      i++;
    }

    this._log(`vault: ${importLines.length} imports, ${actions.length} actions`);
    return { type: 'VaultBlock', importLines, actions };
  }

  // ── paint ──────────────────────────────────────────────────────────────────
  _parsePaint(lines) {
    const rules       = [];
    let currentSel   = null;
    let currentProps = {};

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const indent = this._indent(line);

      if (indent <= 4) {
        if (currentSel !== null) {
          rules.push({ selector: currentSel, props: currentProps });
          this._log(`paint rule "${currentSel}":`, Object.keys(currentProps).join(', '));
        }
        currentSel = trimmed; currentProps = {};
      } else {
        const m = trimmed.match(/^([\w-]+)\s*:\s*(.+)$/);
        if (m) currentProps[m[1]] = this._parsePaintValue(m[2]);
        else this._warn('Bad paint prop:', trimmed);
      }
    }

    if (currentSel !== null) {
      rules.push({ selector: currentSel, props: currentProps });
      this._log(`paint rule "${currentSel}":`, Object.keys(currentProps).join(', '));
    }

    this._log(`paint: ${rules.length} rules`);
    return rules;
  }

  // ── canvas ─────────────────────────────────────────────────────────────────
  _parseCanvas(lines) {
    const clean = lines.filter(l => l.trim() && !l.trim().startsWith('#'));
    if (!clean.length) { this._warn('canvas block is empty'); return null; }
    const base = Math.min(...clean.map(l => this._indent(l)));
    this._log(`canvas: base indent ${base}, ${clean.length} lines`);
    const roots = this._parseNodeTree(clean, base);
    const root = roots.length <= 1
      ? (roots[0] || null)
      : { type: 'Fragment', name: 'Fragment', props: {}, children: roots };
    if (!root) this._warn('canvas produced no root node — check indentation');
    this._log('canvas root:', root ? root.name : 'null');
    return root;
  }

  _parseNodeTree(lines, baseIndent) {
    const nodes = [];
    let i = 0;
    let lastIfNode = null;

    while (i < lines.length) {
      const line    = lines[i];
      const trimmed = line.trim();
      if (!trimmed) { i++; continue; }

      const indent = this._indent(line);
      if (indent < baseIndent) break;
      if (indent > baseIndent) { i++; continue; }

      const node = this._parseNodeLine(trimmed);
      i++;

      // Collect child lines (deeper indent)
      const childLines = [];
      while (i < lines.length) {
        const ct = lines[i].trim();
        if (!ct) { i++; continue; }
        if (this._indent(lines[i]) <= indent) break;
        childLines.push(lines[i]);
        i++;
      }

      if (childLines.length > 0) {
        if (node.type === 'WhenHandler') {
          const minIndent = Math.min(...childLines.filter(l => l.trim()).map(l => this._indent(l)));
          node.body = childLines
            .map(l => l.trim() ? l.replace(new RegExp(`^\\s{${minIndent}}`), '') : '')
            .join('\n')
            .trimEnd();
          this._log(`when "${node.event}" body (${node.body.split('\n').length} lines):`, node.body.split('\n')[0]);
        } else if (node.type === 'IfNode' || node.type === 'ElseMarker') {
          const childBase = Math.min(...childLines.filter(l => l.trim()).map(l => this._indent(l)));
          node.children = this._parseNodeTree(childLines, childBase);
          this._log(`${node.type} children: ${node.children.length} nodes`);
        } else {
          const childBase = Math.min(...childLines.filter(l => l.trim()).map(l => this._indent(l)));
          node.children = this._parseNodeTree(childLines, childBase);
          if (node.children.length && node.children.every(c => c.type === 'PropNode')) {
            node.children.forEach(c => { node.props[c.key] = c.value; });
            node.children = [];
            this._log(`"${node.name}" absorbed ${Object.keys(node.props).length} prop lines`);
          }
          this._log(`"${node.name}" has ${node.children.length} children`);
        }
      }

      if (node.type === 'ElseMarker') {
        if (lastIfNode) {
          lastIfNode.elseChildren = node.children || [];
          this._log(`Attached else block to previous IfNode (${lastIfNode.elseChildren.length} nodes)`);
        } else {
          this._warn('Else without preceding if at same level');
        }
        continue;
      }

      // Handle else if chaining
      if (node.type === 'IfNode' && node.isElseIf) {
        if (lastIfNode && !lastIfNode.elseChildren) {
          lastIfNode.elseChildren = [node];
          this._log(`Attached else if as else of previous IfNode`);
        } else {
          this._warn('Else if without preceding if at same level');
          nodes.push(node);
        }
        lastIfNode = node;
      } else if (node.type === 'IfNode' && !node.isElseIf) {
        nodes.push(node);
        lastIfNode = node;
      } else {
        lastIfNode = null;
        nodes.push(node);
      }
    }

    return nodes;
  }

  _parseNodeLine(text) {
    // when <event>:
    const whenM = text.match(/^when\s+(\w+)\s*:$/);
    if (whenM) {
      this._log(`WhenHandler for "${whenM[1]}"`);
      return { type: 'WhenHandler', event: whenM[1], children: [] };
    }

    // for var in signal:
    const forM = text.match(/^for\s+(\w+)\s+in\s+(\w+)\s*:$/);
    if (forM) {
      this._log(`ForNode: ${forM[1]} in ${forM[2]}`);
      return { type: 'ForNode', varName: forM[1], signal: forM[2], children: [] };
    }

    // else if condition:
    const elseIfM = text.match(/^else\s+if\s+(.+?)\s*:$/);
    if (elseIfM) {
      this._log(`ElseIfNode: ${elseIfM[1]}`);
      return { type: 'IfNode', condition: elseIfM[1], children: [], elseChildren: [], isElseIf: true };
    }

    // if condition:
    const ifM = text.match(/^if\s+(.+?)\s*:$/);
    if (ifM) {
      this._log(`IfNode: ${ifM[1]}`);
      return { type: 'IfNode', condition: ifM[1], children: [], elseChildren: [], isElseIf: false };
    }

    // else: (not added as a node, handled separately in the tree)
    if (text.trim() === 'else:') {
      this._log('ElseMarker (will be attached to preceding IfNode)');
      return { type: 'ElseMarker', children: [] };
    }

    // key: value prop line inside component invocation
    const propLineM = text.match(/^(\w+)\s*:\s*(?:"([^"]*)"|\[\[([^\]]+)\]\]|(.+))$/);
    if (propLineM) {
      const key = propLineM[1];
      const value = propLineM[2] !== undefined ? propLineM[2]
                  : propLineM[3] !== undefined ? { binding: propLineM[3] }
                  : this._parseValue(propLineM[4].trim());
      return { type: 'PropNode', key, value };
    }

    // ComponentName "text" [props...]
    const quotedM = text.match(/^(\w+)\s+"(.*?)"(?:\s+(.+))?$/);
    if (quotedM) {
      const name    = quotedM[1];
      const content = quotedM[2];
      const extraProps = quotedM[3] ? this._parseInlineProps(quotedM[3]) : {};

      const soloM = content.match(/^<<([^>]+)>>$/);
      if (soloM) {
        const bindingExpr = soloM[1];
        if (/[=<>!%&|?:]|\bif\b|\belse\b/.test(bindingExpr)) {
          this._log(`"${name}" complex binding (template): "${content}"`);
          return { type: 'Node', name, template: content, props: extraProps, children: [] };
        } else {
          this._log(`"${name}" solo binding: <<${bindingExpr}>>`);
          return { type: 'Node', name, binding: bindingExpr, props: extraProps, children: [] };
        }
      }

      if (content.includes('<<')) {
        this._log(`"${name}" template: "${content.substring(0, 50)}"`);
        return { type: 'Node', name, template: content, props: extraProps, children: [] };
      }

      this._log(`"${name}" text: "${content.substring(0, 50)}"`);
      return { type: 'Node', name, text: content, props: extraProps, children: [] };
    }

    // ComponentName  prop1:val1  prop2:val2  (no quoted text)
    const propsM = text.match(/^(\w+)\s+(.+)$/);
    if (propsM) {
      const props = this._parseInlineProps(propsM[2]);
      this._log(`"${propsM[1]}" with props:`, Object.keys(props).join(', '));
      return { type: 'Node', name: propsM[1], props, children: [] };
    }

    // Bare node name: Frame
    this._log(`bare node: "${text}"`);
    return { type: 'Node', name: text, props: {}, children: [] };
  }

  _parseInlineProps(raw) {
    const props = {};
    const re    = /(\w+)\s*:\s*(?:"([^"]*)"|\[\[([^\]]+)\]\]|(\S+))/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      props[m[1]] = m[2] !== undefined ? m[2]
                  : m[3] !== undefined ? { binding: m[3] }
                  : this._parseValue(m[4]);
    }
    return props;
  }

  // ── value coercion ─────────────────────────────────────────────────────────
  _parseValue(raw) {
    if (raw === 'null') return null;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (!isNaN(Number(raw))) return Number(raw);
    // Handle quoted strings
    if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"'))) {
      return raw.slice(1, -1);
    }
    return raw;
  }

  _parsePaintValue(raw) {
    const n = Number(raw);
    return isNaN(n) ? raw : n;
  }
}

module.exports = { LuxParser };
