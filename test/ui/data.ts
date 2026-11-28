import type { AgentState } from '../../src/pi/pi-contract.ts';
import { BROWSER_AGENT_TOOL_IDS } from '../../src/storage/workspace-contract.ts';
import type { TaskSummary, WorkspaceSnapshot } from '../../src/storage/workspace-contract.ts';

export const at = '2026-11-03T08:00:00.000Z';
export const ids = {
  task: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  task2: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  session: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  session2: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  request: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
};

const model = { provider: 'fixture', model: 'one', thinkingLevel: 'medium' as const };

export const waitingTask: TaskSummary = {
  id: ids.task,
  title: '价格调研',
  primarySessionId: ids.session,
  paused: false,
  archivedAt: null,
  browserOutcomeReviewedRunId: null,
  createdAt: at,
  updatedAt: at,
  status: 'waiting',
  action: '核对执行过程',
  error: null,
  failure: null,
  latestRun: null,
  browserOutcomeUncertain: false,
  participants: [{
    sessionId: ids.session,
    name: 'Browser Agent',
    toolIds: [...BROWSER_AGENT_TOOL_IDS],
    skillIds: ['browser-use', 'research', 'review', 'planning'],
    status: 'exited',
    action: '等待你的回答',
    error: null,
    model,
  }],
  pending: [{
    sessionId: ids.session,
    agentName: 'Browser Agent',
    request: { requestId: ids.request, kind: 'input', prompt: '公开资料范围？', options: [] },
    plan: null,
  }],
  usage: null,
};

export const finishedTask: TaskSummary = {
  ...waitingTask,
  id: ids.task2,
  title: '竞品价格整理',
  status: 'succeeded',
  action: '已完成',
  pending: [],
  participants: [{
    ...waitingTask.participants[0]!,
    status: 'exited',
    action: '已完成',
  }],
};

export const workspace: WorkspaceSnapshot = {
  tasks: [waitingTask, finishedTask],
  skills: [{ id: 'browser-use', name: 'Browser Use', description: '执行网页任务' }],
  busy: false,
};

export const agentState: AgentState = {
  settings: { version: 3, agent: { provider: 'fixture', model: 'one', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 },
  catalog: [{
    id: 'fixture',
    name: '合成供应商',
    configured: true,
    authTypes: ['api_key'],
    models: [
      { id: 'one', name: '合成模型', thinkingLevels: ['low', 'medium', 'high'] },
      { id: 'two', name: '候选模型', thinkingLevels: ['low', 'medium', 'high'] },
    ],
  }],
  locked: false,
  configurationLocked: false,
  available: true,
  detail: '',
  auth: { state: 'idle' },
  authProvider: null,
};
