import type { ProjectId, TaskId, Project, StoredEvent } from '../domain.ts';
import type { Workbench } from '../workbench.ts';
import type { AgentState, AgentModelSettings } from '../pi-contract.ts';

export type ProjectRow = ReturnType<Workbench['list']>[number];
export type SourceLine = { number: number; text: string };
export type BridgeResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

export interface CodeLeadApi {
  getStatus(): Promise<{ projects: ProjectRow[] }>;
  getAgentState(): Promise<AgentState>;
  selectModel(input: AgentModelSettings): Promise<AgentState>;
  refreshProviders(): Promise<AgentState>;
  connectProvider(provider: string, authType: 'api_key' | 'oauth'): Promise<AgentState>;
  replyProviderAuth(value: string): Promise<AgentState>;
  cancelProviderAuth(): Promise<AgentState>;
  dismissProviderAuth(): Promise<AgentState>;
  disconnectProvider(provider: string): Promise<AgentState>;
  openProviderAuth(provider: string): Promise<void>;
  chooseProject(): Promise<{ selectionId: string; path: string } | null>;
  addProject(input: { selectionId: string; name?: string }): Promise<Project>;
  getProject(id: ProjectId): Promise<Project>;
  getEvents(id: ProjectId, after: number): Promise<StoredEvent[]>;
  getSource(input: { id: ProjectId; path: string; start: number; end: number }): Promise<SourceLine[]>;
  analyze(input: { id: ProjectId; text: string; intent: 'plan' | 'ask' }): Promise<unknown>;
  executeTask(input: { id: ProjectId; task: TaskId; version: string }): Promise<unknown>;
  acceptTask(input: { id: ProjectId; task: TaskId }): Promise<Project>;
  confirmMemory(input: { id: ProjectId; memoryId: string }): Promise<Project>;
  importDocument(id: ProjectId): Promise<Project | null>;
  cancelRun(id: ProjectId): Promise<{ stopping: true }>;
}

declare global {
  interface Window { codelead: CodeLeadApi }
}
