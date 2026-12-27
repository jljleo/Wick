import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import test from 'node:test';
import { parseSync, Visitor } from 'vite';

function violations(file, source) {
  const filename = `v2/renderer/${file}`;
  const result = parseSync(filename, source);
  if (result.errors.length) return result.errors.map(error => `${filename}: ${error.message}`);
  const errors = [];
  const wrapper = file.startsWith('ui/');
  function check(node) {
    const specifier = node?.type === 'TemplateLiteral' && !node.expressions.length
      ? node.quasis[0].value.cooked : node?.value;
    if (typeof specifier !== 'string') return;
    const [request] = specifier.split(/[?#]/, 1);
    const target = request.startsWith('.') ? posix.join(posix.dirname(filename), request) : posix.normalize(request);
    if ((!wrapper && /^@base-ui\/react(?:\/|$)/.test(request)) ||
        /^(?:@radix-ui\/|radix-ui(?:\/|$))/.test(request) ||
        /^(?:src\/renderer|@)\/components\/ui(?:\/|$)/.test(target)) {
      errors.push(`${filename}: 禁止导入 ${specifier}，请从 ${wrapper ? '@base-ui/react' : 'v2/renderer/ui'} 导入`);
    }
  }
  const from = node => check(node.source);
  new Visitor({
    ImportDeclaration: from,
    ExportNamedDeclaration: from,
    ExportAllDeclaration: from,
    ImportExpression: from,
    TSImportType: from,
    TSExternalModuleReference: node => check(node.expression),
    CallExpression({ callee, arguments: args }) {
      if (callee.type === 'Identifier' && callee.name === 'require') check(args[0]);
    },
  }).visit(result.program);
  return errors;
}

test('V2 renderer respects the UI import boundary', () => {
  const root = join(import.meta.dirname, '../renderer');
  const errors = [];
  function scan(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const file = posix.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'build', 'dist', 'out'].includes(entry.name)) scan(file);
      } else if (entry.isFile() && /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file)) {
        errors.push(...violations(file, readFileSync(join(root, file), 'utf8')));
      }
    }
  }
  scan('');
  assert.deepEqual(errors, []);
});

test('only V2 ui wrappers may import Base UI, and no renderer may use Radix or V1 ui', () => {
  for (const [file, source, specifier] of [
    ['View.tsx', "import type { Dialog } from '@base-ui/react'", '@base-ui/react'],
    ['View.tsx', "type Props = import('@base-ui/react/dialog').DialogProps", '@base-ui/react/dialog'],
    ['View.tsx', 'import(`@base-ui/react?v=1`)', '@base-ui/react?v=1'],
    ['views/View.tsx', "export { Button } from '@base-ui/react/button'", '@base-ui/react/button'],
    ['ui/Dialog.tsx', "export * from '@radix-ui/react-dialog'", '@radix-ui/react-dialog'],
    ['ui/Dialog.tsx', "import('radix-ui')", 'radix-ui'],
    ['View.js', "require('radix-ui/dialog')", 'radix-ui/dialog'],
    ['View.tsx', "import '@/components/ui/button'", '@/components/ui/button'],
    ['View.tsx', "import '@/components/./ui/button'", '@/components/./ui/button'],
    ['ui/Dialog.tsx', "import '../../../src/renderer/./components/ui'", '../../../src/renderer/./components/ui'],
  ]) {
    const errors = violations(file, source);
    assert.equal(errors.length, 1, source);
    assert.ok(errors[0].includes(file) && errors[0].includes(specifier));
    assert.ok(errors[0].includes(file.startsWith('ui/') ? '@base-ui/react' : 'v2/renderer/ui'));
  }
});

test('allows wrappers, unrelated packages, comments and strings', () => {
  assert.deepEqual(violations('ui/forms/Input.tsx', "import '@base-ui/react'; import '@base-ui/react/input'"), []);
  assert.deepEqual(violations('View.tsx', `
    import './ui/button';
    import '@base-ui/reactive';
    // import 'radix-ui';
    const label = "require('@radix-ui/react-dialog')";
    export const view = <button>{label}</button>;
  `), []);
});

test('reports unparseable sources', () => {
  assert.match(violations('Broken.tsx', 'import {').join(), /Broken\.tsx/);
});
