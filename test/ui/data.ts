import type { AgentState } from '../../src/pi-contract.ts';
import type { AgentDefinition, TaskSummary, WorkspaceSnapshot } from '../../src/workspace-contract.ts';
import { projectId } from '../../src/domain.ts';

export const at = '2026-11-03T08:00:00.000Z';
export const ids = {
  project: projectId.parse('11111111-1111-4111-8111-111111111111'),
  project2: projectId.parse('22222222-2222-4222-8222-222222222222'),
  task: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  task2: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  session: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  session2: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  general: '10000000-0000-4000-8000-000000000001',
  request: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
};

const model = { provider: 'fixture', model: 'one', thinkingLevel: 'medium' as const };

export const generalAgent: AgentDefinition = {
  id: ids.general,
  name: '通用 Agent',
  role: 'general',
  toolIds: ['repository', 'browser', 'delegate'],
  skillIds: ['planning'],
  model: null,
  instructions: '根据目标完成工作',
  builtin: true,
  archived: false,
  createdAt: at,
  updatedAt: at,
};

export const waitingTask: TaskSummary = {
  id: ids.task,
  projectId: ids.project,
  title: '价格调研',
  primarySessionId: ids.session,
  paused: false,
  createdAt: at,
  updatedAt: at,
  status: 'waiting',
  action: '核对执行过程',
  error: null,
  latestRun: null,
  participants: [{
    sessionId: ids.session,
    definitionId: ids.general,
    name: '通用 Agent',
    role: 'general',
    toolIds: ['repository', 'browser', 'delegate'],
    skillIds: ['planning'],
    status: 'exited',
    action: '等待你的回答',
    error: null,
    model,
  }],
  pending: [{
    sessionId: ids.session,
    agentName: '通用 Agent',
    request: { requestId: ids.request, kind: 'input', prompt: '公开资料范围？', options: [] },
    plan: null,
  }],
  usage: null,
};

export const finishedTask: TaskSummary = {
  ...waitingTask,
  id: ids.task2,
  projectId: ids.project2,
  title: '代码审阅',
  status: 'succeeded',
  action: '已完成',
  pending: [],
  participants: [{
    ...waitingTask.participants[0]!,
    sessionId: ids.session2,
    status: 'exited',
    action: '已完成',
  }],
};

export const workspace: WorkspaceSnapshot = {
  projects: [
    { id: ids.project, name: '市场调研', path: '/synthetic/market', createdAt: at, busy: false },
    { id: ids.project2, name: 'CodeLead', path: '/synthetic/code', createdAt: at, busy: false },
  ],
  tasks: [waitingTask, finishedTask],
  agents: [generalAgent],
  skills: [{ id: 'planning', name: '任务规划', description: '根据目标整理方案' }],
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
