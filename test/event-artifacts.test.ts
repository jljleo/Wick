import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countEventFileArtifacts,
  extractEventFileArtifacts,
  countEventScreenshots,
} from '../src/renderer/lib/event-artifacts.ts';
import type { StoredTaskEvent } from '../src/renderer/lib/event-artifacts.ts';

const at = '2026-01-01T00:00:00.000Z';
const sessionId = '11111111-1111-4111-8111-111111111111';
const runId = '22222222-2222-4222-8222-222222222222';

function event(over: Partial<StoredTaskEvent>): StoredTaskEvent {
  return {
    id: 1, agentId: sessionId, runId, at, kind: 'status', text: '', exitCode: 0,
    ...over,
  } as StoredTaskEvent;
}

test('无文本的截断命令日志只计入文件，不计入截图', () => {
  const command = event({
    text: '',
    commandAction: {
      command: 'printf long', cwd: '/tmp/task', tier: 2, network: false, writable: false,
      exitCode: 0, truncated: true, logPath: 'command-abcd.log',
    },
  });
  assert.deepEqual(extractEventFileArtifacts(command), [{
    key: `${sessionId}:1:command:command-abcd.log`,
    sessionId,
    eventId: 1,
    path: 'command-abcd.log',
    action: 'command',
    scope: 'artifact',
  }]);
  assert.equal(countEventFileArtifacts([command]), 1);
  assert.equal(countEventScreenshots([command]), 0);
});

test('未截断命令没有日志，不产生虚假文件条目；本地文件动作与命令日志可同时出现', () => {
  const unlogged = event({
    commandAction: {
      command: 'printf short', cwd: '/tmp/task', tier: 2, network: false, writable: false,
      exitCode: null, truncated: false,
    },
  });
  assert.deepEqual(extractEventFileArtifacts(unlogged), []);
  assert.equal(countEventFileArtifacts([unlogged]), 0);

  const both = event({
    localFileAction: {
      action: 'write', outcome: 'completed', scope: 'artifact',
      path: 'report.md', sizeBytes: 12, summary: '写入 report.md',
    },
    commandAction: {
      command: 'printf long', cwd: '/tmp/task', tier: 2, network: false, writable: false,
      exitCode: 0, truncated: true, logPath: 'command-efgh.log',
    },
  });
  assert.deepEqual(extractEventFileArtifacts(both).map(item => item.path), ['report.md', 'command-efgh.log']);
  assert.equal(countEventFileArtifacts([both]), 2);
});
