import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { z } from 'zod';
import {
  cognitionActionSchema, topicFingerprint,
} from '../src/core/cognition-contract.ts';
import { retractionTombstoneSchema } from '../src/storage/cognition-store.ts';
import { cognitionToolParameters } from '../src/core/task-interaction.ts';
import { approvalEventSchema, UserError } from '../src/storage/domain.ts';
import { eventSchema } from '../src/storage/domain.ts';
import { commitmentRecordSchema } from '../src/core/proactivity-contract.ts';
import { LOCAL_FILE_READ_TOOL_IDS, LOCAL_FILE_TOOL_IDS, LOCAL_FILE_WRITE_TOOL_IDS, localFileToolActionSchema } from '../src/local/local-contract.ts';
import {
  commandActionSchema,
  runCommandActionSchema,
  runCommandInputSchema,
  setCommandsEnabledInputSchema,
} from '../src/local/command-contract.ts';
import { runCommandTool } from '../src/pi/pi-command.ts';
import { createLocalFileTool } from '../src/pi/pi-local-files.ts';
import { createSkillTool } from '../src/pi/agent-skills.ts';
import { loadSkillActionSchema } from '../src/local/skill-contract.ts';
import { HOME_SYSTEM_PROMPT, TASK_SYSTEM_PROMPT } from '../src/pi/pi-session.ts';
import { WEB_FETCH_PROMPT } from '../src/pi/pi-web-fetch.ts';
import {
  BROWSER_AGENT_NAME, BROWSER_AGENT_TOOL_IDS, BROWSER_TOOL_IDS, DESKTOP_TOOL_IDS, HOME_AGENT_TOOL_IDS, TASK_AGENT_TOOL_IDS,
  browserAgentSnapshotSchema, type TaskOutcomeSnapshot,
} from '../src/storage/workspace-contract.ts';
import { agentOpenSchema, HOME_ORCHESTRATION_TOOL_IDS, peerActionSchema, peerResultSchema } from '../src/core/agent-contract.ts';
import { createHomeOrchestrationTools } from '../src/core/home-orchestration-tools.ts';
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

test('peerResultSchema 允许无载荷成功，但仍拒绝成功带 error 或失败缺 error', () => {
  assert.equal(peerResultSchema.safeParse({ kind: 'capability', ok: true }).success, true);
  assert.equal(peerResultSchema.safeParse({ kind: 'capability', ok: true, data: { path: 'x' } }).success, true);
  assert.equal(peerResultSchema.safeParse({ kind: 'capability', ok: true, data: null }).success, true);
  assert.equal(peerResultSchema.safeParse({
    kind: 'capability', ok: true, error: { code: 'E', message: '失败' },
  }).success, false);
  assert.equal(peerResultSchema.safeParse({ kind: 'capability', ok: false }).success, false);
  assert.equal(peerResultSchema.safeParse({
    kind: 'capability', ok: false, error: { code: 'E', message: '失败' },
  }).success, true);
  assert.equal(peerResultSchema.safeParse({
    kind: 'capability', ok: false, data: { path: 'x' }, error: { code: 'E', message: '失败' },
  }).success, false);
});

test('agentOpenSchema 接受有界动态 skillIds/toolIds，并拒绝空白、越界与未知字段', () => {
  const base = {
    agentId: crypto.randomUUID(), cwd: '/tmp/cwd', directory: '/tmp/pi', sessionDirectory: '/tmp/sessions',
    sessionFile: null, instructions: '指令',
    settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
  };
  const dynamicTools = Array.from({ length: 30 }, (_, index) => `mcp__server__tool-${index}`);
  assert.equal(agentOpenSchema.safeParse({ ...base, skillIds: ['browser-use', 'custom-skill'], toolIds: dynamicTools }).success, true);
  assert.equal(agentOpenSchema.safeParse({ ...base, toolIds: ['mcp__server__tool'] }).success, true);
  assert.equal(agentOpenSchema.safeParse({ ...base, toolIds: [] }).success, false);
  assert.equal(agentOpenSchema.safeParse({ ...base, toolIds: [''] }).success, false);
  assert.equal(agentOpenSchema.safeParse({ ...base, toolIds: ['x'.repeat(161)] }).success, false);
  assert.equal(agentOpenSchema.safeParse({ ...base, toolIds: Array.from({ length: 129 }, (_, index) => `tool-${index}`) }).success, false);
  assert.equal(agentOpenSchema.safeParse({ ...base, skillIds: Array.from({ length: 129 }, (_, index) => `skill-${index}`) }).success, false);
  assert.equal(agentOpenSchema.safeParse({ ...base, unknownCapability: true }).success, false);
});

test('approvalEventSchema 兼容历史事件并校验可选详情与 Folder Grant 作用域', () => {
  const legacy = {
    approvalId: 'approval-1', phase: 'requested', capability: 'desktop_click', actionSummary: '点击「发送」',
    targetApp: 'Safari', riskReason: '会提交表单',
  };
  assert.equal(approvalEventSchema.safeParse(legacy).success, true);
  const extended = {
    ...legacy, detailLines: ['命令：ls -la', '工作目录：/tmp'], sandboxWarning: '当前环境无 OS 沙箱',
    grantScopeOptions: ['task', 'persistent'], grantedScope: 'persistent',
  };
  assert.equal(approvalEventSchema.safeParse(extended).success, true);
  assert.equal(approvalEventSchema.safeParse({ ...legacy, detailLines: Array.from({ length: 13 }, () => '行') }).success, false);
  assert.equal(approvalEventSchema.safeParse({ ...legacy, detailLines: ['x'.repeat(301)] }).success, false);
  assert.equal(approvalEventSchema.safeParse({ ...legacy, sandboxWarning: 'x'.repeat(301) }).success, false);
  assert.equal(approvalEventSchema.safeParse({ ...legacy, grantScopeOptions: [] }).success, false);
  assert.equal(approvalEventSchema.safeParse({ ...legacy, grantScopeOptions: ['task', 'task'] }).success, false);
  assert.equal(approvalEventSchema.safeParse({ ...legacy, grantScopeOptions: ['task', 'persistent', 'task'] }).success, false);
  assert.equal(approvalEventSchema.safeParse({ ...legacy, grantScopeOptions: ['forever'] }).success, false);
  assert.equal(approvalEventSchema.safeParse({ ...legacy, grantedScope: 'forever' }).success, false);
  assert.equal(approvalEventSchema.safeParse({ ...legacy, unexpected: true }).success, false);
});

test('browserAgentSnapshotSchema 接受动态 skillIds/toolIds，历史 Browser Agent 快照仍归一化', () => {
  const model = { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium' };
  const instructions = '执行当前任务。';
  const dynamicTools = Array.from({ length: 30 }, (_, index) => `mcp__server__tool-${index}`);
  const dynamic = browserAgentSnapshotSchema.parse({
    name: 'Wick', instructions, model, toolIds: dynamicTools, skillIds: ['browser-use', 'team-skill'],
  });
  assert.deepEqual(dynamic.toolIds, dynamicTools, 'Wick 快照不得把动态工具过滤回静态列表');
  assert.deepEqual(dynamic.skillIds, ['browser-use', 'team-skill']);

  const legacyBrowser = browserAgentSnapshotSchema.parse({
    name: BROWSER_AGENT_NAME, instructions, model,
    toolIds: ['legacy_tool', 'submit_plan'], skillIds: ['planning'],
  });
  assert.deepEqual(legacyBrowser.toolIds, [...BROWSER_AGENT_TOOL_IDS]);

  assert.equal(browserAgentSnapshotSchema.safeParse({
    name: 'Wick', instructions, model, toolIds: [], skillIds: [],
  }).success, false);
  assert.equal(browserAgentSnapshotSchema.safeParse({
    name: 'Wick', instructions, model, toolIds: [''],
  }).success, false);
  assert.equal(browserAgentSnapshotSchema.safeParse({
    name: 'Wick', instructions, model, toolIds: ['x'.repeat(161)],
  }).success, false);
  assert.equal(browserAgentSnapshotSchema.safeParse({
    name: 'Wick', instructions, model,
    toolIds: Array.from({ length: 129 }, (_, index) => `tool-${index}`),
  }).success, false);
  assert.equal(browserAgentSnapshotSchema.safeParse({
    name: 'Wick', instructions, model, toolIds: ['web_fetch'],
    skillIds: Array.from({ length: 129 }, (_, index) => `skill-${index}`),
  }).success, false);
  assert.equal(browserAgentSnapshotSchema.safeParse({
    name: 'Wick', instructions, model, toolIds: ['web_fetch'], skillIds: [''],
  }).success, false);
});

test('本地文件工具角色边界：Home 只有只读三件套，Task 拥有完整受管集合', () => {
  for (const id of LOCAL_FILE_READ_TOOL_IDS) {
    assert.ok((HOME_AGENT_TOOL_IDS as readonly string[]).includes(id), `Home 缺少只读工具 ${id}`);
    assert.ok((TASK_AGENT_TOOL_IDS as readonly string[]).includes(id), `Task 缺少只读工具 ${id}`);
  }
  for (const id of LOCAL_FILE_WRITE_TOOL_IDS) {
    assert.equal((HOME_AGENT_TOOL_IDS as readonly string[]).includes(id), false, `Home 绝不能装配写入工具 ${id}`);
    assert.ok((TASK_AGENT_TOOL_IDS as readonly string[]).includes(id), `Task 缺少写入工具 ${id}`);
  }
});

test('fileContext 与 localFileAction 事件字段严格校验且路径不得逃出受管目录', () => {
  const base = { kind: 'status' as const, text: '本地文件动作', exitCode: null };
  assert.equal(eventSchema.safeParse({
    ...base, fileContext: { items: [{ id: crypto.randomUUID(), label: 'notes.md', kind: 'file' }] },
  }).success, true);
  assert.equal(eventSchema.safeParse({
    ...base, localFileAction: { action: 'write', outcome: 'completed', path: 'out/report.md', summary: '写入' },
  }).success, true);
  assert.equal(eventSchema.safeParse({
    ...base, localFileAction: { action: 'write', outcome: 'completed', path: '../escape.md', summary: '写入' },
  }).success, false);
  assert.equal(eventSchema.safeParse({
    ...base, localFileAction: { action: 'write', outcome: 'completed', path: '/abs/report.md', summary: '写入' },
  }).success, false);
  assert.equal(eventSchema.safeParse({
    ...base, fileContext: { items: [{ id: crypto.randomUUID(), label: 'notes.md', kind: 'file', path: '/tmp/x' }] },
  }).success, false);
  assert.equal(eventSchema.safeParse({
    ...base, localFileAction: { action: 'delete', outcome: 'completed', summary: '删除' },
  }).success, false);
  assert.equal(eventSchema.safeParse({
    ...base, localFileAction: {
      action: 'trash', outcome: 'completed', scope: 'grant',
      absolutePath: '/Users/example/Projects/demo/old.txt', sizeBytes: 12, summary: '移入废纸篓',
    },
  }).success, true);
  assert.equal(eventSchema.safeParse({
    ...base, localFileAction: {
      action: 'restore', outcome: 'completed', scope: 'grant',
      absolutePath: '/Users/example/Projects/demo/old.txt', backupId: 'abcdef0123456789', summary: '恢复',
    },
  }).success, true);
  assert.equal(eventSchema.safeParse({
    ...base, localFileAction: {
      action: 'trash', outcome: 'completed', scope: 'dropbox', summary: '移入废纸篓',
    },
  }).success, false);
});

test('run_command 入参严格：executable/command 二选一、shell 模式显式，拒绝宿主字段', () => {
  assert.equal(runCommandInputSchema.safeParse({ executable: 'ls', args: ['-la'] }).success, true);
  assert.equal(runCommandInputSchema.safeParse({ command: 'ls | wc -l', shell: true }).success, true);
  assert.equal(runCommandInputSchema.safeParse({ executable: 'ls', allowNetwork: true, writable: true }).success, true);
  assert.equal(runCommandInputSchema.safeParse({}).success, false);
  assert.equal(runCommandInputSchema.safeParse({ executable: 'ls', command: 'ls', shell: true }).success, false);
  assert.equal(runCommandInputSchema.safeParse({ executable: 'ls', shell: true }).success, false);
  assert.equal(runCommandInputSchema.safeParse({ command: 'ls' }).success, false);
  assert.equal(runCommandInputSchema.safeParse({ command: 'ls', shell: true, args: ['-la'] }).success, false);
  for (const hostOwned of [
    { env: { SECRET: 'x' } }, { approved: true }, { approvalId: 'a' }, { sandboxProfile: '/tmp/x.sb' },
    { taskId: crypto.randomUUID() }, { sessionId: crypto.randomUUID() },
  ]) {
    assert.equal(runCommandInputSchema.safeParse({ executable: 'ls', ...hostOwned }).success, false,
      `host-owned field must be rejected: ${JSON.stringify(hostOwned)}`);
  }
  assert.equal(runCommandActionSchema.safeParse({ name: 'run_command', executable: 'ls' }).success, true);
  assert.equal(runCommandActionSchema.safeParse({ name: 'other', executable: 'ls' }).success, false);
  assert.equal(setCommandsEnabledInputSchema.safeParse({ enabled: false }).success, true);
  assert.equal(setCommandsEnabledInputSchema.safeParse({ enabled: 'no' }).success, false);
  assert.equal(setCommandsEnabledInputSchema.safeParse({ enabled: true, extra: 1 }).success, false);
});

test('commandAction 事件无密钥字段：严格校验命令行/工作目录/退出码/截断与相对日志路径', () => {
  const base = {
    command: 'npm run build', cwd: '/tmp/artifacts/task', tier: 2, network: false, writable: true,
    exitCode: 0, truncated: true, logPath: 'command-abc.log',
  };
  assert.equal(commandActionSchema.safeParse(base).success, true);
  assert.equal(commandActionSchema.safeParse({ ...base, tier: 3 }).success, false);
  assert.equal(commandActionSchema.safeParse({ ...base, logPath: '/tmp/leak.log' }).success, false);
  assert.equal(commandActionSchema.safeParse({ ...base, logPath: '../escape.log' }).success, false);
  assert.equal(commandActionSchema.safeParse({ ...base, exitCode: null }).success, true);
  assert.equal(commandActionSchema.safeParse({ ...base, secret: 'x' }).success, false);
  const event = eventSchema.safeParse({ kind: 'command', text: '命令已结束', exitCode: 0, commandAction: base });
  assert.equal(event.success, true);
  assert.equal(eventSchema.safeParse({
    kind: 'command', text: '命令已结束', exitCode: 0, commandAction: { ...base, env: { TOKEN: 'x' } },
  }).success, false);
});

test('run_command 是 Task-only 工具：HOME 工具集不含它，TypeBox 参数与 Zod 入参奇偶一致', () => {
  assert.ok((TASK_AGENT_TOOL_IDS as readonly string[]).includes('run_command'));
  assert.equal((HOME_AGENT_TOOL_IDS as readonly string[]).includes('run_command'), false);
  const tool = runCommandTool(async () => { throw new Error('not executed'); });
  const parameterKeys = new Set(Object.keys((tool.parameters as { properties: Record<string, unknown> }).properties));
  const inputKeys = new Set(Object.keys(runCommandInputSchema.shape));
  assert.deepEqual([...parameterKeys].sort(), [...inputKeys].sort());
  for (const key of ['name', 'env', 'approved', 'sandboxProfile', 'taskId']) {
    assert.equal(parameterKeys.has(key), false, `${key} 不得暴露给模型`);
  }
});

test('fs_* TypeBox 参数与 Zod 动作奇偶一致，宿主字段不允许进入本地文件动作', () => {
  const valid: Record<string, Record<string, unknown>> = {
    fs_list: {},
    fs_read: { path: '/tmp/read.md' },
    fs_search: { query: 'needle' },
    fs_write: { path: 'out.md', content: '' },
    fs_edit: { path: 'out.md', oldText: 'a', newText: 'b' },
    fs_move: { from: 'a.md', to: 'b.md' },
    fs_trash: { path: 'old.md' },
  };
  const hostFields = ['taskId', 'sessionId', 'runId', 'approved', 'signal', 'scope', 'run'];
  for (const name of LOCAL_FILE_TOOL_IDS) {
    const tool = createLocalFileTool(name, async () => { throw new Error('not executed'); });
    const parameters = tool.parameters as { properties: Record<string, unknown>; additionalProperties?: boolean };
    const branch = localFileToolActionSchema.options.find(option => option.shape.name.value === name);
    assert.ok(branch, `${name} 缺少 Zod 动作分支`);
    const typeKeys = Object.keys(parameters.properties).sort();
    const zodKeys = Object.keys(branch.shape).filter(key => key !== 'name').sort();
    assert.deepEqual(typeKeys, zodKeys, `${name} TypeBox/Zod 参数不一致`);
    assert.equal(parameters.additionalProperties, false, `${name} 必须拒绝额外参数`);
    assert.equal(branch.safeParse({ name, ...valid[name] }).success, true);
    for (const field of hostFields) {
      assert.equal(branch.safeParse({ name, ...valid[name], [field]: 'host-owned' }).success, false,
        `${name} 不得接受宿主字段 ${field}`);
    }
    assert.equal(branch.safeParse({ ...valid[name], name: 'other' }).success, false);
  }
});

test('load_skill TypeBox 参数与 Zod 动作奇偶一致并隔离宿主字段', () => {
  const tool = createSkillTool(async () => { throw new Error('not executed'); });
  const parameters = tool.parameters as { properties: Record<string, unknown>; additionalProperties?: boolean };
  assert.deepEqual(Object.keys(parameters.properties).sort(), Object.keys(loadSkillActionSchema.shape).sort());
  assert.equal(parameters.additionalProperties, false);
  assert.equal(loadSkillActionSchema.safeParse({ skillId: 'review' }).success, true);
  assert.equal(loadSkillActionSchema.safeParse({ skillId: 'review', resourcePath: 'references/guide.md' }).success, true);
  for (const field of ['sessionId', 'taskId', 'runId', 'approved', 'signal']) {
    assert.equal(loadSkillActionSchema.safeParse({ skillId: 'review', [field]: 'host-owned' }).success, false);
  }
});

test('command schema 全部 .strict()，并通过递归审计', () => {
  const violations: string[] = [];
  findNonStrictObjectSchemas(runCommandInputSchema, 'command.input', violations);
  findNonStrictObjectSchemas(runCommandActionSchema, 'command.action', violations);
  findNonStrictObjectSchemas(commandActionSchema, 'command.event', violations);
  findNonStrictObjectSchemas(setCommandsEnabledInputSchema, 'command.setEnabled', violations);
  assert.deepEqual(violations, []);
});

test('inspect_task 是 Home-only 只读工具：TypeBox 参数与 Zod 动作/结果奇偶一致', async () => {
  assert.ok((HOME_AGENT_TOOL_IDS as readonly string[]).includes('inspect_task'));
  assert.equal((TASK_AGENT_TOOL_IDS as readonly string[]).includes('inspect_task'), false,
    '后台 Task 绝不能装配 inspect_task');
  assert.ok((HOME_ORCHESTRATION_TOOL_IDS as readonly string[]).includes('inspect_task'));

  const taskId = crypto.randomUUID();
  const task: TaskOutcomeSnapshot = {
    taskId, title: '资料核对', status: 'succeeded', archived: false,
    updatedAt: '2026-12-14T08:00:00.000Z', latestRunId: crypto.randomUUID(),
    latestRunStatus: 'succeeded', outcomeSummary: '已完成核对。', pendingReason: null,
    browserOutcomeUncertain: false, artifactCount: 0, artifacts: [], runEvidence: null,
  };
  const sessionId = crypto.randomUUID();
  const artifact = { sessionId, runId: task.latestRunId!, kind: 'file' as const, name: 'report.md',
    relativePath: 'report.md', at: task.updatedAt };
  task.runEvidence = { sessionId, runId: task.latestRunId!, status: 'succeeded',
    hasFileWrites: true, artifactCount: 1, artifacts: [artifact] };
  task.artifacts = [artifact];
  task.artifactCount = 1;
  const requested: Array<{ taskId: string }> = [];
  const tools = createHomeOrchestrationTools(async action => {
    if (action.kind !== 'inspect_task') throw new Error('unexpected peer action');
    requested.push({ taskId: action.taskId });
    return { kind: 'inspect_task', task, commitments: [], offers: [] };
  });
  const tool = tools.find(item => item.name === 'inspect_task');
  assert.ok(tool, 'Home 工具集必须暴露 inspect_task');
  const parameters = tool.parameters as { properties: Record<string, unknown>; additionalProperties?: boolean };
  assert.deepEqual(Object.keys(parameters.properties), ['taskId']);
  assert.equal(parameters.additionalProperties, false);

  const run = (params: Record<string, unknown>) =>
    tool.execute('call', params as never, undefined, undefined, undefined as never);
  const reply = await run({ taskId });
  assert.doesNotMatch(JSON.stringify(reply.content), /sessionId/);
  assert.ok(!JSON.stringify(reply.content).includes(sessionId));
  assert.match(JSON.stringify(reply.content), /report\.md/);
  for (const extra of [{ sessionId }, { runId: task.latestRunId }]) {
    await assert.rejects(run({ taskId, ...extra }));
    assert.equal(peerActionSchema.safeParse({ kind: 'inspect_task', taskId, ...extra }).success, false);
  }
  assert.deepEqual(requested, [{ taskId }]);
  await assert.rejects(run({ taskId: 'not-a-uuid' }), '非法 UUID 必须被拒绝');
  await assert.rejects(run({ taskId, extra: true }), '多余字段必须被拒绝');

  assert.equal(peerActionSchema.safeParse({ kind: 'inspect_task', taskId }).success, true);
  assert.equal(peerActionSchema.safeParse({ kind: 'inspect_task', taskId: 'not-a-uuid' }).success, false);
  assert.equal(peerActionSchema.safeParse({ kind: 'inspect_task', taskId, extra: true }).success, false);
  assert.equal(peerResultSchema.safeParse({ kind: 'inspect_task', task, commitments: [], offers: [] }).success, true);
  assert.equal(peerResultSchema.safeParse({ kind: 'inspect_task', task }).success, false,
    '守约与提醒槽位必须显式给出（可为空数组）');
  assert.equal(peerResultSchema.safeParse({ kind: 'inspect_task', task: { ...task, extra: true }, commitments: [], offers: [] }).success,
    false, '任务结论不得夹带未知字段');
  assert.deepEqual(findNonStrictObjectSchemas(peerActionSchema, 'peerAction'), []);
  assert.deepEqual(findNonStrictObjectSchemas(peerResultSchema, 'peerResult'), []);
});

test('manage_commitment 是 Home-only 工具：TypeBox 参数与 Zod 动作奇偶一致且拒绝周期字段', async () => {
  assert.ok((HOME_AGENT_TOOL_IDS as readonly string[]).includes('manage_commitment'));
  assert.equal((TASK_AGENT_TOOL_IDS as readonly string[]).includes('manage_commitment'), false,
    '后台 Task 绝不能装配 manage_commitment');
  assert.ok((HOME_ORCHESTRATION_TOOL_IDS as readonly string[]).includes('manage_commitment'));

  const invoked: unknown[] = [];
  const commitmentId = crypto.randomUUID();
  const commitment = commitmentRecordSchema.parse({
    id: commitmentId, summary: '复查登录材料', condition: '两份材料仍不一致', entityRefs: [],
    taskId: null, checkAt: '2026-12-14T09:30:00.000Z', expiresAt: '2026-12-14T11:30:00.000Z',
    status: 'pending', resultSummary: null, createdAt: '2026-12-14T08:00:00.000Z',
    updatedAt: '2026-12-14T08:00:00.000Z',
  });
  const tools = createHomeOrchestrationTools(async action => {
    if (action.kind !== 'manage_commitment') throw new Error('unexpected peer action');
    invoked.push(action);
    return action.action === 'cancel'
      ? { kind: 'manage_commitment', action: 'cancel', commitment: { ...commitment, status: 'cancelled' } }
      : { kind: 'manage_commitment', action: 'create', commitment };
  });
  const tool = tools.find(item => item.name === 'manage_commitment');
  assert.ok(tool, 'Home 工具集必须暴露 manage_commitment');
  const parameters = tool.parameters as { properties: Record<string, unknown>; additionalProperties?: boolean };
  const branch = peerActionSchema.options.find(option => option.shape.kind.value === 'manage_commitment');
  assert.ok(branch, 'peerActionSchema 缺少 manage_commitment 分支');
  const zodKeys = Object.keys(branch.shape).filter(key => key !== 'kind').sort();
  assert.deepEqual(Object.keys(parameters.properties).sort(), zodKeys,
    'manage_commitment TypeBox 参数必须与 Zod 动作字段一致');
  assert.equal(parameters.additionalProperties, false);

  const checkAt = '2026-12-14T09:30:00.000Z';
  const expiresAt = '2026-12-14T11:30:00.000Z';
  const run = (params: Record<string, unknown>) =>
    tool.execute('call', params as never, undefined, undefined, undefined as never);
  await run({
    action: 'create', summary: '复查登录材料', condition: '两份材料仍不一致',
    entityRefs: ['notes.md'], taskId: null, checkAt, expiresAt,
  });
  assert.deepEqual(invoked[0], {
    kind: 'manage_commitment', action: 'create', summary: '复查登录材料',
    condition: '两份材料仍不一致', entityRefs: ['notes.md'], taskId: null, checkAt, expiresAt,
  });
  await run({ action: 'cancel', commitmentId });
  assert.deepEqual(invoked[1], { kind: 'manage_commitment', action: 'cancel', commitmentId });

  for (const recurring of [{ recurrence: 'daily' }, { cron: '0 9 * * *' }, { every: 'day' }]) {
    await assert.rejects(run({
      action: 'create', summary: '每日复查', condition: '仍不一致', checkAt, expiresAt, ...recurring,
    }), error => error instanceof UserError && error.status === 400 && /一次性守约/.test(error.message),
    JSON.stringify(recurring));
  }
  assert.equal(invoked.length, 2, '周期请求必须在调用 peer 之前被拒绝');
  await assert.rejects(run({ action: 'cancel', commitmentId: 'not-a-uuid' }));
  await assert.rejects(run({ action: 'create', summary: '多字段', condition: 'x', checkAt, expiresAt, extra: true }));

  const base = { kind: 'manage_commitment', action: 'create', summary: '复查', condition: '仍不一致', checkAt, expiresAt } as const;
  assert.equal(peerActionSchema.safeParse(base).success, true);
  assert.equal(peerActionSchema.safeParse({ kind: 'manage_commitment', action: 'cancel', commitmentId }).success, true);
  assert.equal(peerActionSchema.safeParse({ ...base, recurrence: 'daily' }).success, false,
    'strict Zod 动作必须拒绝未声明的周期字段');
  assert.equal(peerActionSchema.safeParse({ ...base, extra: true }).success, false);
  assert.equal(peerActionSchema.safeParse({ kind: 'manage_commitment', action: 'cancel', commitmentId: 'bad' }).success, false);
  assert.equal(peerResultSchema.safeParse({ kind: 'manage_commitment', action: 'cancel', commitment: null }).success, true);
  assert.equal(peerResultSchema.safeParse({ kind: 'manage_commitment', action: 'cancel' }).success, false);
});

test('list_tasks 结果必须携带有界 outcomeSummary 与非负 artifactCount', () => {
  const taskId = crypto.randomUUID();
  const base = { taskId, title: '资料核对', status: 'succeeded', updatedAt: '2026-12-14T08:00:00.000Z' };
  const parse = (task: Record<string, unknown>) => peerResultSchema.safeParse({ kind: 'list_tasks', tasks: [task] }).success;
  assert.equal(parse({ ...base, outcomeSummary: '已完成核对。', artifactCount: 2 }), true);
  assert.equal(parse(base), false, '缺少结论摘要与产物数量时必须拒绝');
  assert.equal(parse({ ...base, outcomeSummary: 'x'.repeat(401), artifactCount: 0 }), false);
  assert.equal(parse({ ...base, outcomeSummary: '已完成核对。', artifactCount: -1 }), false);
});

test('src/storage 不得从 src/core 导入任何值或类型（消除存储与核心循环依赖）', async () => {
  const storageDir = join(process.cwd(), 'src/storage');
  const entries = await readdir(storageDir);
  const violations: string[] = [];
  for (const name of entries) {
    if (!name.endsWith('.ts')) continue;
    const source = await readFile(join(storageDir, name), 'utf8');
    if (/from\s+['"]\.\.\/core\//.test(source)) violations.push(name);
  }
  assert.deepEqual(violations, []);
});

test('前后台工具边界：Home 独占浏览器与桌面工具，Task 彻底剥离前台工具', () => {
  for (const id of [...BROWSER_TOOL_IDS, ...DESKTOP_TOOL_IDS]) {
    assert.ok((HOME_AGENT_TOOL_IDS as readonly string[]).includes(id), `Home 缺少前台工具 ${id}`);
    assert.equal((TASK_AGENT_TOOL_IDS as readonly string[]).includes(id), false, `Task 绝不能装配前台工具 ${id}`);
  }
  assert.equal((HOME_AGENT_TOOL_IDS as readonly string[]).includes('load_skill'), false, 'Home 不装配 load_skill');
  assert.equal((HOME_AGENT_TOOL_IDS as readonly string[]).includes('run_command'), false, 'Home 不装配 run_command');
});

test('交办与续接仅允许模型传业务参数，逐项回执必须由宿主返回合法 outcome', async () => {
  const taskId = crypto.randomUUID(), runId = crypto.randomUUID();
  const item = { taskId, title: '核对', status: 'running' };
  const tools = createHomeOrchestrationTools(async action => {
    if (action.kind === 'dispatch_tasks') return { kind: action.kind, executor: 'wick', tasks: [{ ...item, outcome: 'accepted' }] };
    if (action.kind === 'continue_task') return { kind: action.kind, ...item, runId, outcome: 'unknown' };
    throw Error('unexpected');
  });
  for (const kind of ['dispatch_tasks', 'continue_task'] as const) {
    const tool = tools.find(entry => entry.name === kind)!;
    const dispatch = kind === 'dispatch_tasks';
    const schema = tool.parameters as { properties: Record<string, unknown>; additionalProperties?: boolean };
    assert.deepEqual(Object.keys(schema.properties), dispatch ? ['taskKind', 'tasks'] : ['taskId', 'prompt', 'summary']);
    assert.equal(schema.additionalProperties, false);
    const params = dispatch ? { taskKind: 'general', tasks: [{ title: '核对', prompt: '看报告' }] } : { taskId, prompt: '继续' };
    const invoke = (input: unknown) => tool.execute('call', input as never, undefined, undefined, undefined as never);
    if (dispatch) {
      const { Value } = await import('typebox/value');
      for (const raw of [{ tasks: params.tasks }, { ...params, taskKind: 'codex' },
        ...['auto', 'codex', 'wick'].map(developerTool => ({ ...params, developerTool }))]) {
        assert.equal(Value.Check(tool.parameters, raw), false);
        assert.equal(peerActionSchema.safeParse({ kind, ...raw }).success, false);
        await assert.rejects(invoke(raw));
      }
    }
    assert.ok(peerActionSchema.safeParse({ kind, ...params }).success);
    assert.match(JSON.stringify((await invoke(params)).content), dispatch ? /accepted/ : /unknown/);
    for (const extra of [{ sessionId: crypto.randomUUID() }, { runId }, { outcome: 'accepted' }]) {
      const bad = dispatch ? { tasks: [{ ...params.tasks![0], ...extra }] } : { ...params, ...extra };
      await assert.rejects(invoke(bad));
      assert.equal(peerActionSchema.safeParse({ kind, ...bad }).success, false);
    }
    for (const outcome of ['accepted', 'failed', 'unknown', 'started', undefined]) {
      const value = dispatch ? { kind, executor: 'wick', tasks: [{ ...item, outcome }] } : { kind, ...item, runId, outcome };
      assert.equal(peerResultSchema.safeParse(value).success, ['accepted', 'failed', 'unknown'].includes(outcome ?? ''));
    }
    if (dispatch) {
      assert.equal(peerResultSchema.safeParse({ kind, tasks: [{ ...item, outcome: 'accepted' }] }).success, false, '内置交办必须声明 executor');
      assert.equal(peerResultSchema.safeParse({ kind, executor: 'Codex', tasks: [{ ...item, outcome: 'accepted' }] }).success, false, '内置交办不能冒充 Codex');
    }
  }
});

test('共享 web_fetch 提示词限定公网且不跨角色指挥', () => {
  assert.match(WEB_FETCH_PROMPT, /公网/);
  for (const forbidden of ['fs_', '修改项目', '运行测试', 'run_command', '浏览器工具', 'list_tabs', 'observe']) {
    assert.equal(WEB_FETCH_PROMPT.includes(forbidden), false, `WEB_FETCH_PROMPT 不得引用角色独占内容 ${forbidden}`);
  }
});

test('Home 与 Task 系统提示词角色隔离且不堆砌刚性阻断', () => {
  assert.match(HOME_SYSTEM_PROMPT, /桌面工具（仅 Home 前台）/);
  assert.doesNotMatch(HOME_SYSTEM_PROMPT, /桌面工具（仅后台任务）/);
  for (const forbidden of ['桌面工具（仅 Home 前台）', 'developerTool', 'dispatch_tasks']) {
    assert.equal(TASK_SYSTEM_PROMPT.includes(forbidden), false, `TASK_SYSTEM_PROMPT 不得包含 ${forbidden}`);
  }
  for (const forbidden of ['保持零审批', '只跑必要的一次']) {
    assert.equal(TASK_SYSTEM_PROMPT.includes(forbidden), false, `TASK_SYSTEM_PROMPT 不得包含死限制 ${forbidden}`);
  }
  assert.match(TASK_SYSTEM_PROMPT, /重新验证/);
});

test('dispatch_tasks 与 list_tasks 工具描述覆盖 receiptState 与 executor 真源', () => {
  const tools = createHomeOrchestrationTools(async () => { throw new Error('unexpected invoke'); });
  const dispatch = tools.find(tool => tool.name === 'dispatch_tasks')!.description;
  const list = tools.find(tool => tool.name === 'list_tasks')!.description;
  for (const description of [dispatch, list]) {
    assert.match(description, /receiptState/);
    for (const state of ['accepted', 'running', 'queued', 'completed', 'failed', 'unknown']) {
      assert.ok(description.includes(state), `工具描述缺少 receiptState 枚举项 ${state}`);
    }
    assert.match(description, /executor=Codex/);
  }
  assert.match(dispatch, /executor=wick/);
});

test('list_tasks 内外参数互斥且拒绝宿主字段', async () => {
  const { Value } = await import('typebox/value');
  const tool = createHomeOrchestrationTools(async () => { throw new Error('unexpected'); }).find(t => t.name === 'list_tasks')!;
  const externalSessionId = crypto.randomUUID();
  for (const raw of [{}, { limit: 20 }, { externalAction: 'open', externalSessionId },
    { externalSessionId }, { externalAction: 'status', limit: 1 }, { externalAction: 'supplement', includeArchived: true },
    { externalAction: 'open', sessionId: externalSessionId }, { homeRunId: externalSessionId }, { limit: 21 }]) {
    const valid = peerActionSchema.safeParse({ kind: 'externalAction' in raw ? 'external_session' : 'list_tasks', ...raw }).success;
    assert.equal(Value.Check(tool.parameters, raw), valid, JSON.stringify(raw));
    if (!valid) await assert.rejects(tool.execute('call', raw as never, undefined, undefined, undefined as never));
  }
});
