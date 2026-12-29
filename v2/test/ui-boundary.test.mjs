import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import test from 'node:test';
import { parseSync, Visitor } from 'vite';

const nativeControls = new Set(['button', 'input', 'select', 'textarea']);
const forbiddenRuntimeApis = new Map([
  ['getUserMedia', '权限与采集归主进程受控路径'],
  ['getDisplayMedia', '权限与采集归主进程受控路径'],
  ['powerSaveBlocker', '禁止强制唤醒设备'],
]);

function stringLiteral(node) {
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
  return typeof node?.value === 'string' ? node.value : undefined;
}

function isTypeOnlyImport(node) {
  return node.importKind === 'type' || (node.specifiers?.length > 0 && node.specifiers.every(s => s.importKind === 'type'));
}

function isTypeOnlyExport(node) {
  return node.exportKind === 'type' || (node.specifiers?.length > 0 && node.specifiers.every(s => s.exportKind === 'type'));
}

function violations(file, source) {
  const filename = `v2/renderer/${file}`;
  const result = parseSync(filename, source);
  if (result.errors.length) return result.errors.map(error => `${filename}: ${error.message}`);
  const errors = [];
  const wrapper = file.startsWith('ui/');
  function checkImport(node, typeOnly = false) {
    const specifier = stringLiteral(node);
    if (typeof specifier !== 'string') return;
    const [request] = specifier.split(/[?#]/, 1);
    const target = request.startsWith('.') ? posix.join(posix.dirname(filename), request) : posix.normalize(request);
    if ((!wrapper && /^@base-ui\/react(?:\/|$)/.test(request)) ||
        /^(?:@radix-ui\/|radix-ui(?:\/|$))/.test(request) ||
        /^(?:src\/renderer|@)\/components\/ui(?:\/|$)/.test(target)) {
      errors.push(`${filename}: 禁止导入 ${specifier}，请从 ${wrapper ? '@base-ui/react' : 'v2/renderer/ui'} 导入`);
      return;
    }
    if (!typeOnly && (/^(?:node:|electron(?:\/|$))/.test(request) || /^v2\/(?:main|pi|preload)(?:\/|$)/.test(target))) {
      errors.push(`${filename}: 禁止在渲染进程运行时导入 ${specifier}，请通过 preload 桥接或 v2/core 契约传递`);
    }
  }
  new Visitor({
    ImportDeclaration(node) { checkImport(node.source, isTypeOnlyImport(node)); },
    ExportNamedDeclaration(node) { if (node.source) checkImport(node.source, isTypeOnlyExport(node)); },
    ExportAllDeclaration(node) { checkImport(node.source, node.exportKind === 'type'); },
    ImportExpression(node) { checkImport(node.source, false); },
    TSImportType(node) { checkImport(node.source, true); },
    TSExternalModuleReference(node) { checkImport(node.expression, false); },
    JSXOpeningElement(node) {
      if (!wrapper && node.name?.type === 'JSXIdentifier' && nativeControls.has(node.name.name)) {
        errors.push(`${filename}: 禁止直接使用原生 <${node.name.name}>，请改用 v2/renderer/ui/ 中的 Base UI 封装`);
      }
    },
    JSXAttribute(node) {
      if (node.name?.type === 'JSXIdentifier' && node.name.name === 'dangerouslySetInnerHTML') {
        errors.push(`${filename}: 禁止使用 dangerouslySetInnerHTML，请改用受控 JSX 渲染`);
      }
    },
    AssignmentExpression(node) {
      if (node.left?.type !== 'MemberExpression') return;
      const prop = node.left.computed ? stringLiteral(node.left.property) : node.left.property?.name;
      if (prop === 'innerHTML') errors.push(`${filename}: 禁止写入 innerHTML，请改用受控 JSX 渲染`);
    },
    Identifier(node) {
      const reason = forbiddenRuntimeApis.get(node.name);
      if (reason) errors.push(`${filename}: 禁止使用 ${node.name}（${reason}）`);
    },
    MemberExpression(node) {
      if (!node.computed) return;
      const prop = stringLiteral(node.property);
      const reason = prop && forbiddenRuntimeApis.get(prop);
      if (reason) errors.push(`${filename}: 禁止使用 ${prop}（${reason}）`);
    },
    CallExpression({ callee, arguments: args }) {
      if (callee.type === 'Identifier' && callee.name === 'require') checkImport(args[0], false);
      const fn = callee.type === 'Identifier' ? callee.name
        : callee.type === 'MemberExpression' && !callee.computed ? callee.property?.name : undefined;
      if (!wrapper && (fn === 'createElement' || fn === 'jsx' || fn === 'jsxs')) {
        const tag = stringLiteral(args[0]);
        if (tag && nativeControls.has(tag)) {
          errors.push(`${filename}: 禁止直接使用原生 <${tag}>，请改用 v2/renderer/ui/ 中的 Base UI 封装`);
        }
      }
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
  assert.deepEqual(violations('ui/forms/Input.tsx', "import '@base-ui/react'; import '@base-ui/react/input'; export const X = () => <textarea />;"), []);
  assert.deepEqual(violations('View.tsx', `
    import type { GuideBridge } from '../preload/drag.ts';
    import { type Foo } from '../main/index.ts';
    import './ui/button';
    import '@base-ui/reactive';
    // import 'radix-ui'; <button />
    const label = "require('@radix-ui/react-dialog') <input>";
    export const view = <div>{label}</div>;
  `), []);
});

test('blocks raw native interactive controls outside v2/renderer/ui', () => {
  for (const [source, tag] of [
    ['export const A = () => <button type="button">OK</button>;', 'button'],
    ['export const A = () => <input type="text" />;', 'input'],
    ['export const A = () => <select><option /></select>;', 'select'],
    ['export const A = () => <textarea />;', 'textarea'],
    ['import React from "react"; export const A = () => React.createElement("button", null);', 'button'],
  ]) {
    const errors = violations('View.tsx', source);
    assert.equal(errors.length, 1, source);
    assert.ok(errors[0].includes(`<${tag}>`) && errors[0].includes('v2/renderer/ui/'));
  }
});

test('blocks runtime host imports and unsafe browser APIs in v2/renderer', () => {
  for (const [source, needle] of [
    ["import fs from 'node:fs';", 'node:fs'],
    ["import { ipcRenderer } from 'electron';", 'electron'],
    ["import { x } from '../main/index.ts';", '../main/index.ts'],
    ["import { y } from '../pi/sdk.ts';", '../pi/sdk.ts'],
    ["import { z } from '../preload/index.ts';", '../preload/index.ts'],
    ["export const A = () => <div dangerouslySetInnerHTML={{ __html: 'x' }} />;", 'dangerouslySetInnerHTML'],
    ["export function f(el: HTMLElement) { el.innerHTML = 'x'; }", 'innerHTML'],
    ["export const f = () => navigator.mediaDevices.getUserMedia({ audio: true });", 'getUserMedia'],
    ["export const f = () => navigator.mediaDevices.getDisplayMedia({});", 'getDisplayMedia'],
    ["export const f = (x: any) => x.powerSaveBlocker.start('prevent-app-suspension');", 'powerSaveBlocker'],
  ]) {
    const errors = violations('View.tsx', source);
    assert.equal(errors.length, 1, source);
    assert.ok(errors[0].includes(needle), errors[0]);
  }
});

test('reports unparseable sources', () => {
  assert.match(violations('Broken.tsx', 'import {').join(), /Broken\.tsx/);
});
