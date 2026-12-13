import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cognitionActionSchema, topicFingerprint,
} from '../src/core/cognition-contract.ts';
import { retractionTombstoneSchema } from '../src/storage/cognition-store.ts';
import { cognitionToolParameters } from '../src/core/task-interaction.ts';
import { HOME_AGENT_TOOL_IDS, TASK_AGENT_TOOL_IDS } from '../src/storage/workspace-contract.ts';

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
