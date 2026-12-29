import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { parseSync, Visitor } from 'vite';
import { z } from 'zod';

function findNonStrict(schema, path, findings = [], seen = new Set()) {
  if (!schema || typeof schema !== 'object' || !('_zod' in schema) || seen.has(schema)) return findings;
  seen.add(schema);
  const def = schema._zod?.def;
  if (!def || typeof def.type !== 'string') return findings;
  switch (def.type) {
    case 'object': {
      if (def.catchall?._zod?.def?.type !== 'never') {
        findings.push(`${path}: 对象 schema 缺少 .strict()`);
      }
      for (const [key, child] of Object.entries(def.shape ?? {})) {
        findNonStrict(child, `${path}.${key}`, findings, seen);
      }
      break;
    }
    case 'union':
    case 'discriminated_union':
      (def.options ?? []).forEach((option, index) => findNonStrict(option, `${path}[${index}]`, findings, seen));
      break;
    case 'optional':
    case 'nullable':
    case 'default':
    case 'readonly':
    case 'catch':
      findNonStrict(def.innerType, path, findings, seen);
      break;
    case 'array':
      findNonStrict(def.element, `${path}[]`, findings, seen);
      break;
    case 'record':
      findNonStrict(def.valueType, `${path}[*]`, findings, seen);
      break;
    case 'tuple':
      (def.items ?? []).forEach((item, index) => findNonStrict(item, `${path}[${index}]`, findings, seen));
      break;
    case 'pipe':
      findNonStrict(def.in, path, findings, seen);
      findNonStrict(def.out, path, findings, seen);
      break;
    case 'intersection':
      findNonStrict(def.left, path, findings, seen);
      findNonStrict(def.right, path, findings, seen);
      break;
    case 'lazy':
      if (typeof def.getter === 'function') findNonStrict(def.getter(), path, findings, seen);
      break;
    default:
      break;
  }
  return findings;
}

function coreImportViolations(file, source) {
  const filename = `v2/core/${file}`;
  const result = parseSync(filename, source);
  if (result.errors.length) return result.errors.map(error => `${filename}: ${error.message}`);
  const errors = [];
  function check(node) {
    const specifier = node?.type === 'TemplateLiteral' && !node.expressions.length
      ? node.quasis[0].value.cooked : node?.value;
    if (typeof specifier !== 'string') return;
    const [request] = specifier.split(/[?#]/, 1);
    const target = request.startsWith('.') ? posix.join(posix.dirname(filename), request) : posix.normalize(request);
    if (/^(?:node:|electron(?:\/|$))/.test(request) ||
        /^v2\/(?:main|renderer|pi|preload)(?:\/|$)/.test(target) ||
        /^src(?:\/|$)/.test(target)) {
      errors.push(`${filename}: v2/core 必须保持纯契约与状态逻辑，禁止导入 ${specifier}`);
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

test('strict schema walker flags top-level and nested non-strict Zod objects', () => {
  const nested = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('ok'), items: z.array(z.object({ id: z.string() })) }).strict(),
    z.object({ kind: z.literal('bad'), meta: z.record(z.string(), z.object({ flag: z.boolean() }).optional()) }),
  ]);
  const findings = findNonStrict(nested, 'sample');
  assert.deepEqual(findings, [
    'sample[0].items[]: 对象 schema 缺少 .strict()',
    'sample[1]: 对象 schema 缺少 .strict()',
    'sample[1].meta[*]: 对象 schema 缺少 .strict()',
  ]);
});

function listFiles(root, testExt, prefix = '') {
  const out = [];
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const rel = prefix ? posix.join(prefix, entry.name) : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(root, testExt, rel));
    else if (entry.isFile() && testExt.test(entry.name)) out.push(rel);
  }
  return out.sort();
}

test('every exported Zod object schema under v2/core enforces .strict()', async () => {
  const dir = join(import.meta.dirname, '../core');
  let checked = 0;
  const findings = [];
  for (const file of listFiles(dir, /\.ts$/)) {
    const mod = await import(pathToFileURL(join(dir, file)).href);
    for (const [name, value] of Object.entries(mod)) {
      if (value && typeof value === 'object' && '_zod' in value) {
        checked++;
        findNonStrict(value, `v2/core/${file}:${name}`, findings);
      }
    }
  }
  assert.ok(checked >= 20, `expected >=20 V2 core schemas, found ${checked}`);
  assert.deepEqual(findings, []);
});

test('v2/core stays pure and rejects host, renderer, pi, preload or V1 imports', () => {
  const dir = join(import.meta.dirname, '../core');
  const errors = [];
  for (const file of listFiles(dir, /\.[cm]?[jt]sx?$/)) {
    errors.push(...coreImportViolations(file, readFileSync(join(dir, file), 'utf8')));
  }
  assert.deepEqual(errors, []);

  for (const source of [
    "import { readFile } from 'node:fs/promises';",
    "import { app } from 'electron';",
    "import { openHomeStore } from '../main/home-store.ts';",
    "import { Home } from '../renderer/home.tsx';",
    "import { versions } from '../pi/sdk.ts';",
    "import type { GuideBridge } from '../preload/drag.ts';",
    "import { x } from '../../src/core/types.ts';",
  ]) {
    const bad = coreImportViolations('sample.ts', source);
    assert.equal(bad.length, 1, source);
    assert.match(bad[0], /纯契约与状态逻辑/);
  }
});
