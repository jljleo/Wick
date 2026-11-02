import type { AgentState, AgentModelSettings } from '../pi-contract.ts';
import type { AgentView, AgentMessage, AgentTurn, AgentStoredEvent } from '../agent-contract.ts';
import type { Message, PlanEvent, TaskGroupView, UserAnswer, UserRequest } from '../domain.ts';

export type BridgeResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

export type ProjectSummary = { id: string; name: string; path: string; createdAt: string; busy: boolean };
export type WorkspaceMessage = AgentMessage & { taskId: string; taskTitle: string };
export type TaskView = AgentView & { latestRun: AgentTurn | null; pendingPlan: PlanEvent | null; pendingRequest: UserRequest | null };
export type ProjectDetail = ProjectSummary & { messages: Message[]; taskGroups: TaskGroupView[]; agents: AgentView[];
  tasks: TaskView[]; conversation: WorkspaceMessage[] };

export interface GoalLeadApi {
  getProjects(): Promise<ProjectSummary[]>;
  getProject(id: string): Promise<ProjectDetail>;
  chooseProjectDirectory(): Promise<{ selectionId: string; path: string } | null>;
  addProject(input: { selectionId: string; name?: string }): Promise<ProjectSummary>;
  deleteProject(input: { id: string }): Promise<void>;
  createAgent(input:{id:string;title:string;instructions?:string}):Promise<AgentView>;
  startAgent(input:{id:string;agentId:string}):Promise<AgentView>;
  exitAgent(input:{id:string;agentId:string}):Promise<void>;
  deleteAgent(input:{id:string;agentId:string}):Promise<void>;
  getAgentDetail(input:{id:string;agentId:string}):Promise<{agent:AgentView;messages:AgentMessage[];runs:AgentTurn[]}>;
  sendAgentMessage(input:{id:string;agentId:string;text:string}):Promise<{runId:string}>;
  cancelAgentRun(input:{id:string;agentId:string}):Promise<{stopping:boolean}>;
  pauseAgent(input:{id:string;agentId:string}):Promise<AgentView>;
  interveneAgent(input:{id:string;agentId:string;text:string}):Promise<{runId:string}>;
  respondToPlan(input:{id:string;agentId:string;planId:string;revision:number;accepted:boolean}):Promise<void>;
  respondToRequest(input:{id:string;agentId:string;requestId:string;answer:UserAnswer}):Promise<void>;
  getEvents(input: { id: string; after: number }): Promise<AgentStoredEvent[]>;
  getScreenshot(input:{id:string;agentId:string;eventId:number;path:string}):Promise<string>;
  getAgentState(): Promise<AgentState>;
  selectModel(input: AgentModelSettings): Promise<AgentState>;
  refreshProviders(): Promise<AgentState>;
  connectProvider(provider: string, authType: 'api_key' | 'oauth'): Promise<AgentState>;
  replyProviderAuth(value: string): Promise<AgentState>;
  cancelProviderAuth(): Promise<AgentState>;
  dismissProviderAuth(): Promise<AgentState>;
  disconnectProvider(provider: string): Promise<AgentState>;
  openProviderAuth(provider: string): Promise<void>;
}
