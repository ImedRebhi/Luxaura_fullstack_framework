'use strict';

/**
 * Luxaura Framework v3 — Public Node.js API
 */

const { LuxParser }   = require('./parser');
const { LuxCompiler } = require('./compiler');
const { VaultServer } = require('./vault/server');

module.exports = {
  LuxParser,
  LuxCompiler,
  VaultServer,

  /** Parse .lux source → AST */
  parse(source, filename) {
    return new LuxParser(source, filename || 'input.lux').parse();
  },

  /** Compile AST → { clientJS, vaultJS, paintCSS, html } */
  compile(ast, options) {
    return new LuxCompiler(ast, options || {}).compile();
  },

  /** One-shot: parse + compile */
  transform(source, filename, options) {
    const ast = this.parse(source, filename);
    return this.compile(ast, options);
  },
};
