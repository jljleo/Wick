import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { projectId, UserError, userAnswerSchema } from '../domain.ts';
import { piModelSelectionSchema, piSettingsSchema } from '../pi-contract.ts';
import type { GoalLeadApi, RendererDiagnosticEvent } from './contract.ts';
import { agentDefinitionInputSchema, usageFilterSchema } from '../workspace-contract.ts';
import type { PiHost } from '../pi-host.ts';
import type { Store } from '../store.ts';
import type { Workbench } from '../workbench.ts';
import type { IpcMethod } from './ipc-channels.ts';

type ApiResult<K extends IpcMethod> = Awaited<ReturnType<GoalLeadApi[K]>>;
type IpcWireInput<K extends IpcMethod> =
  K extends 'connectProvider' ? { provider: string; authType: 'api_key' | 'oauth' } :
  K extends 'replyProviderAuth' ? { value: string } :
  K extends 'disconnectProvider' | 'openProviderAuth' ? { provider: string } :
  Parameters<GoalLeadApi[K]> extends [] ? undefined : Parameters<GoalLeadApi[K]>[0];

export type RegisterIpcAction = <K extends IpcMethod, T extends IpcWireInput<K>>(
  method: K,
  schema: z.ZodType<T>,
  operation: (input: T) => ApiResult<K> | Promise<ApiResult<K>>,
) => void;

export interface IpcActionDependencies {
  lead: Workbench;
  store: Store;
  agentRuntime: PiHost;
  chooseDirectory(): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  reportRendererEvent(event: RendererDiagnosticEvent, errorName?: string): void;
}

export function registerIpcActions(register: RegisterIpcAction, dependencies: IpcActionDependencies) {
  const { lead, store, agentRuntime } = dependencies;
  const choices = new Map<string, { path: string; expiresAt: number }>();
  const empty = z.undefined().optional();
  const idInput = z.object({ id: z.uuid() }).strict();
  const providerInput = z.object({ provider: z.string().min(1).max(160) }).strict();
  const taskInput = z.object({ taskId: z.uuid() }).strict();
  const participantInput = taskInput.extend({ sessionId: z.uuid() });
  const runtimeIdle = () => {
    if (agentRuntime.snapshot().locked) throw new UserError('任务、设置或认证进行中，请完成后重试。', 409);
  };

  register('getAgentState', empty, () => agentRuntime.snapshot());
  register('selectModel', piSettingsSchema, input => { runtimeIdle(); return agentRuntime.configure(input); });
  register('refreshProviders', empty, () => { runtimeIdle(); return agentRuntime.refresh(); });
  register('connectProvider', providerInput.extend({ authType: z.enum(['api_key', 'oauth']) }), input => {
    runtimeIdle();
    return agentRuntime.startLogin(input.provider, input.authType);
  });
  register('replyProviderAuth', z.object({ value: z.string().max(16000) }).strict(), input => agentRuntime.replyLogin(input.value));
  register('cancelProviderAuth', empty, () => agentRuntime.cancelLogin());
  register('dismissProviderAuth', empty, () => agentRuntime.dismissAuth());
  register('disconnectProvider', providerInput, input => { runtimeIdle(); return agentRuntime.disconnect(input.provider); });
  register('openProviderAuth', providerInput, async input => {
    const state = agentRuntime.snapshot();
    const auth = state.auth;
    if (auth.state !== 'running' || !auth.url || state.authProvider !== input.provider) throw new UserError('暂无该供应商的验证链接。');
    const url = new URL(auth.url);
    if (url.protocol !== 'https:' || url.username || url.password) throw new UserError('验证链接无效。');
    await dependencies.openExternal(url.href);
  });
  register('getProjects', empty, () => lead.list());
  register('getWorkspace', empty, () => lead.workspace());
  register('chooseProjectDirectory', empty, async () => {
    const path = await dependencies.chooseDirectory();
    if (!path) return null;
    const selectionId = randomUUID();
    choices.set(selectionId, { path, expiresAt: Date.now() + 5 * 60_000 });
    return { selectionId, path };
  });
  register('addProject', z.object({ selectionId: z.uuid(), name: z.string().trim().max(120).optional() }).strict(), async input => {
    const selected = choices.get(input.selectionId);
    choices.delete(input.selectionId);
    if (!selected || selected.expiresAt < Date.now()) throw new UserError('目录选择已过期，请重新选择。', 409);
    const project = await lead.addProject({ path: selected.path, name: input.name });
    return { ...project, busy: false };
  });
  register('deleteProject', idInput, input => lead.deleteProject(projectId.parse(input.id)));
  register('createTask', z.object({ projectId: z.uuid(), title: z.string().trim().min(1).max(160), model: piModelSelectionSchema.optional() }).strict(),
    input => lead.createTask({ ...input, projectId: projectId.parse(input.projectId) }));
  register('getTask', taskInput, input => lead.getTask(input.taskId));
  register('addTaskAgent', taskInput.extend({ definitionId: z.uuid() }), input => lead.addTaskAgent(input));
  register('sendTaskMessage', taskInput.extend({ sessionId: z.uuid().optional(), text: z.string().trim().min(1).max(20000) }), input => lead.sendTaskMessage(input));
  register('pauseTask', taskInput, input => lead.pauseTask(input.taskId));
  register('cancelTask', taskInput, input => lead.cancelTask(input.taskId));
  register('exitTask', taskInput, input => lead.exitTask(input.taskId));
  register('deleteTask', taskInput, input => lead.deleteTask(input.taskId));
  register('interveneTask', taskInput.extend({ sessionId: z.uuid().optional(), text: z.string().trim().min(1).max(4000) }), input => lead.interveneTask(input));
  register('respondToTaskPlan', participantInput.extend({ planId: z.uuid(), revision: z.number().int().min(1), accepted: z.boolean() }), input => lead.answerTaskPlan(input));
  register('respondToTaskRequest', participantInput.extend({ requestId: z.uuid(), answer: userAnswerSchema }), input => lead.answerTaskRequest(input));
  register('getTaskScreenshot', participantInput.extend({ eventId: z.number().int().positive(), path: z.string().min(1).max(1000) }), input => lead.taskScreenshot(input));
  register('getUsage', usageFilterSchema, input => store.workspace.usage(input));
  register('reportRendererEvent', z.object({
    event: z.enum(['renderer.error', 'renderer.unhandledrejection']),
    errorName: z.string().max(80).optional(),
  }).strict(), input => {
    dependencies.reportRendererEvent(input.event, input.errorName);
  });
  register('saveAgentDefinition', agentDefinitionInputSchema.extend({ id: z.uuid().optional() }), input => lead.saveAgentDefinition(input));
  register('archiveAgentDefinition', z.object({ id: z.uuid(), archived: z.boolean() }).strict(), input => lead.archiveAgentDefinition(input.id, input.archived));
}
