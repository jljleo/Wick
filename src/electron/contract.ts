import type { ProjectId, TaskId, Project, StoredEvent } from '../domain.ts';
import type { ProjectView, WorkspaceView, SessionRecord, SessionRow, WorkspaceRecord, ModelPreference } from '../workspace-domain.ts';
import type { GitWorkingState } from '../repository.ts';
import type { Workbench } from '../workbench.ts';
import type { AgentState, AgentModelSettings } from '../pi-contract.ts';

export type ProjectRow = ReturnType<Workbench['list']>[number];
export type SourceLine = { number: number; text: string };
export type BridgeResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

export interface CodeLeadApi {
  onBeforeClose(save: () => Promise<boolean>): void;
  getStatus(): Promise<{ projects: ProjectRow[];navigation:import('../workspace-domain.ts').NavigationProject[] }>;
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
  addProject(input: { selectionId: string; name?: string;intent?:'plan'|'ask' }): Promise<Project>;
  getProject(id: ProjectId, sessionId?: string): Promise<WorkspaceView>;
  deleteProject(id:ProjectId):Promise<void>;
  deleteSession(input:{id:ProjectId;sessionId:string}):Promise<void>;
  chooseWorktreePath():Promise<{selectionId:string;path:string}|null>;
  createWorkspace(input:{id:ProjectId;selectionId?:string;operationId?:string;branch:string;workspaceId:string}):Promise<WorkspaceRecord>;
  getWorkspace(id:ProjectId,workspaceId:string):Promise<WorkspaceView>;
  renameWorkspace(input:{id:ProjectId;workspaceId:string;name:string}):Promise<WorkspaceRecord>;
  listWorkspaces(id:ProjectId):Promise<WorkspaceRecord[]>;
  workspaceCapability(id:ProjectId,workspaceId:string):Promise<{available:boolean;reason:string}>;
  workspaceStatus(id:ProjectId,workspaceId:string):Promise<({ok:true}&GitWorkingState)|{ok:true;local:true;path:string}|{ok:false;error:string}>;
  chooseWorkspace():Promise<{selectionId:string;path:string}|null>;
  addWorkspace(input:{id:ProjectId;selectionId:string;name:string}):Promise<WorkspaceRecord>;
  listSessions(id:ProjectId,workspaceId:string):Promise<SessionRow[]>;
  newSession(input:{id:ProjectId;workspaceId:string;title?:string;intent?:'plan'|'ask'}):Promise<SessionRecord>;
  renameSession(input:{id:ProjectId;sessionId:string;title:string}):Promise<SessionRecord>;
  saveSessionDraft(input:{id:ProjectId;sessionId:string;draft:string;intent:'plan'|'ask'}):Promise<SessionRecord>;
  setSessionModel(input:{id:ProjectId;sessionId:string;model:ModelPreference}):Promise<SessionRecord>;
  visitSession(input:{id:ProjectId;sessionId:string}):Promise<SessionRecord>;
  archiveSession(input:{id:ProjectId;sessionId:string;archived:boolean}):Promise<SessionRecord>;
  getEvents(id: ProjectId, after: number, sessionId?: string): Promise<StoredEvent[]>;
  getSource(input: { id: ProjectId; sessionId?:string;path: string; start: number; end: number }): Promise<SourceLine[]>;
  analyze(input: { id: ProjectId; sessionId?:string; text: string; intent: 'plan' | 'ask' }): Promise<unknown>;
  executeTask(input: { id: ProjectId; sessionId?:string; task: TaskId; version: string }): Promise<unknown>;
  acceptTask(input: { id: ProjectId; sessionId?:string;task: TaskId }): Promise<Project>;
  confirmMemory(input: { id: ProjectId; sessionId?:string;memoryId: string }): Promise<Project>;
  importDocument(id: ProjectId): Promise<Project | null>;
  cancelRun(id: ProjectId, sessionId?:string, runId?:string): Promise<{ stopping: true }>;
}

declare global {
  interface Window { codelead: CodeLeadApi }
}
