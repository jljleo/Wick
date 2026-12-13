import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import {
  cognitionActionSchema, topicFingerprint,
} from '../src/core/cognition-contract.ts';
import { retractionTombstoneSchema } from '../src/storage/cognition-store.ts';
import { cognitionToolParameters } from '../src/core/task-interaction.ts';
import { HOME_AGENT_TOOL_IDS, TASK_AGENT_TOOL_IDS } from '../src/storage/workspace-contract.ts';
import { extensionMessageSchema } from '../src/browser/browser-bridge-contract.ts';
import { IPC_MANIFEST } from '../src/electron/ipc-manifest.ts';
import { registerIpcActions } from '../src/electron/ipc-actions.ts';
import type { IpcActionDependencies, RegisterIpcAction } from '../src/electron/ipc-actions.ts';

function findNonStrictObjectSchemas(schema: unknown, path: string, findings: string[] = []): string[] {
  if (!schema || typeof schema !== 'object' || !('_zod' in schema)) return findings;
  const def = (schema as { _zod?: { def?: Record<string, unknown> } })._zod?.def;
  if (!def || typeof def.type !== 'string') return findings;
  switch (def.type) {
    case 'object': {
      const catchall = def.catchall as { _zod?: { def?: { type?: string } } } | undefined;
      if (catchall?._zod?.def?.type !== 'never') {
        findings.push(`${path} (catchall=${catchall?._zod?.def?.type ?? 'none'})`);
      }
      const shape = (def.shape ?? {}) as Record<string, unknown>;
      for (const [key, value] of Object.entries(shape)) {
        findNonStrictObjectSchemas(value, `${path}.${key}`, findings);
      }
      break;
    }
    case 'union':
    case 'discriminated_union': {
      const options = (def.options ?? []) as unknown[];
      options.forEach((option, index) => findNonStrictObjectSchemas(option, `${path}[${index}]`, findings));
      break;
    }
    case 'optional':
    case 'nullable':
    case 'default':
    case 'readonly':
    case 'catch':
      findNonStrictObjectSchemas(def.innerType, path, findings);
      break;
    case 'array':
      findNonStrictObjectSchemas(def.element, `${path}[]`, findings);
      break;
    case 'record':
      findNonStrictObjectSchemas(def.valueType, `${path}[*]`, findings);
      break;
    case 'tuple': {
      const items = (def.items ?? []) as unknown[];
      items.forEach((item, index) => findNonStrictObjectSchemas(item, `${path}[${index}]`, findings));
      break;
    }
    case 'pipe':
      findNonStrictObjectSchemas(def.in, path, findings);
      findNonStrictObjectSchemas(def.out, path, findings);
      break;
    case 'intersection':
      findNonStrictObjectSchemas(def.left, path, findings);
      findNonStrictObjectSchemas(def.right, path, findings);
      break;
    default:
      break;
  }
  return findings;
}

test('manage_memory TypeBox parameters cover every cognition action field', () => {
  // Provenance is host-owned; the model must never be able to spoof it through tool arguments.
  const hostFilled = new Set(['sessionId', 'evidenceCutoffId']);
  const parameterKeys = new Set(Object.keys(cognitionToolParameters.properties));
  for (const [index, branch] of cognitionActionSchema.options.entries()) {
    for (const key of Object.keys(branch.shape)) {
      if (hostFilled.has(key)) {
        assert.equal(parameterKeys.has(key), false, `host-filled field "${key}" must not be exposed to the tool`);
        continue;
      }
      assert.ok(parameterKeys.has(key), `action #${index} field "${key}" is missing from manage_memory parameters`);
    }
  }
  for (const key of parameterKeys) {
    assert.ok(cognitionActionSchema.options.some(branch => key in branch.shape),
      `manage_memory parameter "${key}" is not used by any cognition action`);
  }
});

test('manage_memory is a Home-only write tool', () => {
  assert.ok(HOME_AGENT_TOOL_IDS.includes('manage_memory'));
  assert.equal((TASK_AGENT_TOOL_IDS as readonly string[]).includes('manage_memory'), false);
});

test('topicFingerprint always fits the tombstone schema bound', () => {
  for (const length of [0, 1, 50, 194, 195, 300, 400]) {
    const value = '长'.repeat(length);
    const fingerprint = topicFingerprint(value);
    assert.ok(fingerprint.length <= 200, `length ${fingerprint.length} for input ${length}`);
    const parsed = retractionTombstoneSchema.safeParse({
      id: 'tombstone-contract', topicFingerprint: fingerprint, summary: '长偏好撤回',
      evidenceCutoffId: 'turn-contract', sessionId: null, retractedAt: new Date().toISOString(),
    });
    assert.equal(parsed.success, true, `tombstone schema rejected fingerprint of input length ${length}`);
  }
});

test('strict schema walker flags non-strict top-level and nested Zod objects', () => {
  const nonStrictTop = z.object({ name: z.string() });
  const nonStrictNested = z.object({
    mode: z.union([z.object({ kind: z.literal('a') }).strict(), z.object({ kind: z.literal('b') })]).optional(),
  }).strict();
  const fullyStrict = z.object({
    mode: z.union([z.object({ kind: z.literal('a') }).strict(), z.object({ kind: z.literal('b') }).strict()]).optional(),
  }).strict();

  assert.deepEqual(findNonStrictObjectSchemas(nonStrictTop, 'top'), ['top (catchall=none)']);
  assert.deepEqual(findNonStrictObjectSchemas(nonStrictNested, 'nested'), ['nested.mode[1] (catchall=none)']);
  assert.deepEqual(findNonStrictObjectSchemas(fullyStrict, 'strict'), []);
});

test('every IPC action schema and browser bridge message schema enforces Zod .strict()', () => {
  const registered: Array<[string, z.ZodType]> = [];
  const register: RegisterIpcAction = ((method: string, schema: z.ZodType) => {
    registered.push([method, schema]);
  }) as RegisterIpcAction;
  registerIpcActions(register, {} as IpcActionDependencies);

  assert.equal(registered.length, Object.keys(IPC_MANIFEST).length, 'every IPC_MANIFEST method must register a schema');
  const violations: string[] = [];
  for (const [method, schema] of registered) {
    findNonStrictObjectSchemas(schema, `ipc:${method}`, violations);
  }
  findNonStrictObjectSchemas(extensionMessageSchema, 'bridge:extensionMessageSchema', violations);
  assert.deepEqual(violations, [], `Host boundary schemas must use .strict(): ${violations.join(', ')}`);
});
