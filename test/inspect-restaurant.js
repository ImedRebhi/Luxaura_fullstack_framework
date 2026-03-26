'use strict';
const fs = require('fs');
const { LuxParser } = require('../src/parser');
const { LuxCompiler } = require('../src/compiler');
const source = fs.readFileSync(require('path').join(__dirname, 'restaurant.lux'), 'utf8');
const ast = new LuxParser(source, 'restaurant.lux').parse();
console.log(JSON.stringify(ast.canvas, null, 2));
console.log('---RENDER---');
console.log(new LuxCompiler(ast, { componentName: 'restaurant' }).compile().clientJS);
