import { vi } from 'vitest';
import type { GoalLeadApi } from '../../src/electron/contract.ts';

export const mockApi = {
  getWorkspace: vi.fn(),
  getTask: vi.fn(),
  createTask: vi.fn(),
  renameTask: vi.fn(),
  archiveTask: vi.fn(),
  sendTaskMessage: vi.fn(),
  getTaskSubmission: vi.fn(),
  reviewBrowserOutcome: vi.fn(),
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
  getAgentState: vi.fn(),
  selectModel: vi.fn(),
  refreshProviders: vi.fn(),
  connectProvider: vi.fn(),
  replyProviderAuth: vi.fn(),
  cancelProviderAuth: vi.fn(),
  dismissProviderAuth: vi.fn(),
  disconnectProvider: vi.fn(),
  openProviderAuth: vi.fn(),
  getBrowserTree: vi.fn(),
  getBrowserBridgeInfo: vi.fn(),
  focusBrowserTab: vi.fn(),
  openBrowserTab: vi.fn(),
} satisfies GoalLeadApi;

window.goallead = mockApi;
