import { vi } from 'vitest';
import type { GoalLeadApi } from '../../src/electron/contract.ts';

export const mockApi = {
  getProjects: vi.fn(),
  getWorkspace: vi.fn(),
  getTask: vi.fn(),
  createTask: vi.fn(),
  addTaskAgent: vi.fn(),
  sendTaskMessage: vi.fn(),
  pauseTask: vi.fn(),
  cancelTask: vi.fn(),
  exitTask: vi.fn(),
  deleteTask: vi.fn(),
  interveneTask: vi.fn(),
  respondToTaskRequest: vi.fn(),
  respondToTaskPlan: vi.fn(),
  getTaskScreenshot: vi.fn(),
  getUsage: vi.fn(),
  reportRendererEvent: vi.fn(),
  saveAgentDefinition: vi.fn(),
  archiveAgentDefinition: vi.fn(),
  chooseProjectDirectory: vi.fn(),
  addProject: vi.fn(),
  deleteProject: vi.fn(),
  getAgentState: vi.fn(),
  selectModel: vi.fn(),
  refreshProviders: vi.fn(),
  connectProvider: vi.fn(),
  replyProviderAuth: vi.fn(),
  cancelProviderAuth: vi.fn(),
  dismissProviderAuth: vi.fn(),
  disconnectProvider: vi.fn(),
  openProviderAuth: vi.fn(),
} satisfies GoalLeadApi;

window.goallead = mockApi;
