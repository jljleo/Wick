import type { ExternalState, ExternalUpdate } from '../../../src/codex/codex-contract.ts';
import { interventionKey } from '../../../src/storage/intervention-key.ts';
import type { AppTheme, WickApi, CompanionEvent, CompanionWindowState, VoiceStateSnapshot, VoiceTranscriptDraftEvent } from '../../../src/electron/contract.ts';
import { DEFAULT_VOICE_SETTINGS } from '../../../src/voice/voice-contract.ts';
import type { VoiceModelId, VoiceModelRuntimeState } from '../../../src/voice/voice-contract.ts';
import { projectIslandSurface, selectedIslandCard, summarizeIslandEnvironment } from '../../../src/electron/island-projector.ts';
import type { IslandSelection, IslandTaskSnapshot } from '../../../src/electron/island-projector.ts';
import type { AgentState } from '../../../src/pi/pi-contract.ts';
import type { BrowserBridgeInfo, BrowserTreeSnapshot } from '../../../src/browser/browser-bridge-contract.ts';
import type { HomeDetail, TaskDetail, TaskSummary, TaskSubmission, UsageSummary, WorkspaceSnapshot } from '../../../src/storage/workspace-contract.ts';
import { needsBrowserOutcomeReview } from '../../../src/renderer/store/app-store.ts';
import type {
  ScreenPermissionStatus, ScreenSettings, ScreenSettingsPatch, ScreenWindowSource, StageImageAttachmentInput, StagedImageView,
  CaptureScreenInput,
} from '../../../src/screen/screen-contract.ts';
import type { DesktopPermissions } from '../../../src/desktop/desktop-contract.ts';
import type {
  AdoptFileContextInput, PickLocalFilesInput, StagedFileContextResult, StagedFileContextView,
  AddFolderGrantInput, RestoreFileBackupInput,
  RestoreFileBackupResult, RevealLocalPathInput, RevokeFolderGrantInput,
} from '../../../src/local/local-contract.ts';
import type {
  LocalCapabilitiesStateView, SetCommandsEnabledInput,
} from '../../../src/local/command-contract.ts';
import type {
  AddSkillDirInput, RevokeSkillDirInput, SkillsState, ToggleSkillInput,
} from '../../../src/local/skill-contract.ts';
import type {
  CognitionActionCommand, CognitionActionResult, CognitionInspectionSnapshot, DreamRunReport,
} from '../../../src/core/cognition-contract.ts';
import type { CognitionSettings, CognitionSettingsPatch } from '../../../src/core/cognition-settings.ts';
import type {
  MuteScopeKind, OfferAction, OfferHostOutcome, OfferRecord, OfferResponseAction, OfferSourceKind,
  ProactivityActiveState,
} from '../../../src/core/proactivity-contract.ts';
import type { ProactivitySettings, ProactivitySettingsPatch } from '../../../src/core/proactivity-settings.ts';
import type {
  McpServerView, McpSnapshot, McpTestResult, McpUpsertInput,
} from '../../../src/mcp/mcp-contract.ts';

const defaultCognitionSettings: CognitionSettings = {
  version: 1, enabled: true, dreamerEnabled: true, idleThresholdMinutes: 10,
  maxDreamsPerDay: 2, allowOnBattery: false, dreamerModel: null,
};

const clone = <T,>(value: T): T => structuredClone(value);
const uuid = () => crypto.randomUUID();
const totals = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 });
const voiceModel = (id: VoiceModelId): VoiceModelRuntimeState => ({ id, installed: false, status: 'not_installed',
  progress: 0, bytesDownloaded: 0, bytesTotal: 0, sizeBytes: 0, activeMirror: null, error: null });
const defaultVoiceState = (): VoiceStateSnapshot => ({
  phase: 'idle', triggerMode: null, target: null, activeSttTier: null, activeTtsTier: null,
  audioLevel: 0, elapsedMs: 0, partialTranscript: '', lastTranscript: '', error: null,
  permissions: { microphone: 'granted', speechRecognition: 'granted' },
  models: {
    'vad-silero': voiceModel('vad-silero'),
    'stt-sensevoice-int8': voiceModel('stt-sensevoice-int8'),
    'tts-kokoro-zh-en-int8': voiceModel('tts-kokoro-zh-en-int8'),
  },
  settings: { ...DEFAULT_VOICE_SETTINGS },
  helperSpeechAvailable: true,
  workerStatus: 'ready',
});

export class FakeWickBridge implements WickApi {
  readonly cspNonce = 'test-nonce';
  initialTheme: AppTheme = 'dark';
  workspace: WorkspaceSnapshot = { tasks: [], home: null, skills: [
    { id: 'browser-use', name: '日常浏览器', description: '使用已连接的浏览器' },
    { id: 'research', name: '调研', description: '收集和整理信息' },
    { id: 'review', name: '审阅', description: '检查已有内容' },
    { id: 'planning', name: '规划', description: '组织任务步骤' },
  ] };
  agentState: AgentState = { settings: { version: 3, agent: { provider: '', model: '', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 },
    catalog: [], locked: false, configurationLocked: false, available: false, detail: '', auth: { state: 'idle' }, authProvider: null };
  browserTree: BrowserTreeSnapshot = { running: true, port: 37219, error: null, browsers: [], pendingPairings: [] };
  browserBridgeInfo: BrowserBridgeInfo = { running: true, port: 37219, error: null, extensionPath: '/extension', pairedBrowsers: [] };
  companionState: CompanionWindowState = { previewTaskId: null, homeTaskId: null, hotkey: 'Alt+Space', hotkeyConflict: false,
    bounds: { x: 0, y: 0, width: 720, height: 560 }, surface: 'idle', drawerOpen: false, drawerTab: 'chat', stealth: false,
    displayGeometry: { form: 'notch', displayId: 1, notchWidth: 188, notchHeight: 38, safeAreaTop: 38, canvasWidth: 720, canvasHeight: 560 },
    helperStatus: 'ready', theme: 'dark', reduceMotion: false, desktopControl: null,
    projection: { surface: 'idle', priority: 10, focusCard: null, pendingCount: 0, overflowCount: 0,
      groupedQueue: { approvals: [], deliveries: [], offers: [] } } };
  usage: UsageSummary = { totals: totals(), entries: 0, byDay: [], byTask: [], byAgent: [], byModel: [] };
  cognitionSettings: CognitionSettings = { ...defaultCognitionSettings };
  mcpState: McpSnapshot = { servers: [], activeTools: 0, maxActiveTools: 40, limitReached: false, configError: null };
  mcpPreview: McpTestResult = { tools: [], fingerprint: 'a'.repeat(64), latencyMs: 12 };
  cognitionSnapshot: CognitionInspectionSnapshot = { preferences: [], attentions: [], lastDreamReport: null };
  proactivitySettings: ProactivitySettings = {
    version: 1, enabled: true,
    sources: { internalTasks: true, commitments: true, externalMcp: false },
    maxGateCallsPerDay: 12, mcpSources: [],
  };
  proactivitySnapshot: ProactivityActiveState = {
    generatedAt: new Date().toISOString(),
    settings: {
      enabled: true,
      sources: { internalTasks: true, commitments: true, externalMcp: false },
      maxGateCallsPerDay: 12, gateCallsToday: 0, mcpSources: [],
    },
    activeOffers: [], activeCommitments: [], activeMutes: [], settledCommitments: [],
  };
  screenSettings: ScreenSettings = { version: 2, autoContextEnabled: true, desktopControlEnabled: true, ephemeral: false };
  screenPermission: ScreenPermissionStatus = 'granted';
  screenWindows: ScreenWindowSource[] = [];
  desktopPermissions: DesktopPermissions = { screenRecording: 'granted', accessibility: 'granted' };
  stopDesktopControlCalls = 0;
  submission: TaskSubmission = 'not-applied';
  screenshots = new Map<string, string>();
  stagedImages = new Map<string, StagedImageView>();
  stagedFileContexts = new Map<string, StagedFileContextView>();
  skillsState: SkillsState = {
    skills: this.workspace.skills.map(skill => ({ ...skill, source: 'builtin' as const, enabled: true })),
    externalDirs: [],
    conflicts: [],
    diagnostics: [],
    localSkillsDir: '/test/data/skills',
  };
  /** Paths that the fake host must reject with an explicit reason (hard-blocked simulation). */
  blockedFileContextPaths = new Set<string>();
  pickedFileContextPaths: string[] = [];
  pickedImageLabels: string[] = [];
  localCapabilities: LocalCapabilitiesStateView = {
    artifactRoot: '/tmp/walla-data/artifacts', folderGrants: [], commandsEnabled: true, externalSkillDirs: [],
    commandSandbox: { available: true, platform: 'darwin' },
  };
  revealedPaths: RevealLocalPathInput[] = [];
  restoredBackups: RestoreFileBackupInput[] = [];
  /** Path returned by the fake native folder picker; `null` simulates a cancelled dialog. */
  pickedFolderGrantPath: string | null = '/Users/test/Projects/new-folder';
  completeImagesImmediately = true;
  draftDirty = false;
  voiceState: VoiceStateSnapshot = defaultVoiceState();
  private voiceListeningActive = false;
  private hovering = false;
  private dragInWakeZone = false;
  private selectedItem?: IslandSelection;
  private dismissedPendingKeys = new Set<string>();
  private lastPendingKey: string | null = null;
  private focusedTaskId: string | null = null;
  private collapsedOfferIds: string[] = [];
  private collapsedDeliveries = new Map<string, string | undefined>();
  private details = new Map<string, TaskDetail>();
  private homeDetails = new Map<string, HomeDetail>();
  private listeners = new Set<(event: CompanionEvent) => void>();
  private voiceListeners = new Set<(state: VoiceStateSnapshot) => void>();
  private draftListeners = new Set<(draft: VoiceTranscriptDraftEvent) => void>();
  private proactivityListeners = new Set<(state: ProactivityActiveState) => void>();
  private operations = new Map<string, { taskId: string; input: string }>();
  private submissions = new Map<string, { text: string; runId: string }>();
  private calls = new Map<keyof WickApi, unknown[][]>();
  private errors = new Map<keyof WickApi, { code?: string; message: string }>();

  constructor() { this.seedHome(); }

  private async run<T>(method: keyof WickApi, args: unknown[], action: () => T | Promise<T>): Promise<T> {
    const calls = this.calls.get(method) ?? []; calls.push(clone(args)); this.calls.set(method, calls);
    const failure = this.errors.get(method);
    if (failure) { this.errors.delete(method); throw Object.assign(new Error(failure.message), { code: failure.code }); }
    return action();
  }
  private task(taskId: string): TaskSummary {
    const task = this.workspace.tasks.find(item => item.id === taskId);
    if (!task) throw Object.assign(new Error('任务不存在。'), { code: 'WICK_404' });
    return task;
  }
  private detail(taskId: string): TaskDetail {
    const detail = this.details.get(taskId);
    if (!detail) throw Object.assign(new Error('任务不存在。'), { code: 'WICK_404' });
    detail.task = this.task(taskId);
    return detail;
  }
  private sync(scope: 'workspace' | 'agent' | 'browser' | 'preferences') { this.emitCompanionEvent({ kind: 'sync', scope }); }
  private state() { this.emitCompanionEvent({ kind: 'state', state: clone(this.companionState) }); return clone(this.companionState); }
  private syncCompanionSurface() {
    const env = summarizeIslandEnvironment(this.workspace.tasks as IslandTaskSnapshot[], this.companionState.homeTaskId);
    if (env.pendingInterventionKey !== this.lastPendingKey || env.pendingInterventionKey === null) {
      this.dismissedPendingKeys.clear();
      this.lastPendingKey = env.pendingInterventionKey;
    }
    const projection = projectIslandSurface({
      tasks: this.workspace.tasks as IslandTaskSnapshot[],
      unreadTaskIds: this.companionState.unreadTaskIds ?? [],
      activeOffers: this.proactivitySnapshot.activeOffers,
      focusedTaskId: this.focusedTaskId,
      workbenchFocused: false,
      collapsedOfferIds: this.collapsedOfferIds,
      collapsedDeliveries: this.collapsedDeliveries,
      dismissedInterventionKeys: this.dismissedPendingKeys,
      selected: this.selectedItem,
      quiet: this.companionState.responseMode === 'focus',
      homeTaskId: this.companionState.homeTaskId,
      island: {
        stealth: this.companionState.stealth,
        desktopControlActive: this.companionState.desktopControl !== null,
        voiceListeningActive: this.voiceListeningActive,
        dragInWakeZone: this.dragInWakeZone,
        drawerOpen: this.companionState.drawerOpen,
        hovering: this.hovering,
      },
    });
    this.companionState.surface = projection.surface;
    this.companionState.projection = projection;
  }

  setDragInWakeZone(active: boolean): void {
    this.dragInWakeZone = active;
    this.syncCompanionSurface();
    this.state();
  }

  setVoiceListeningActive(active: boolean): void {
    if (this.voiceListeningActive === active) return;
    this.voiceListeningActive = active;
    if (active) {
      this.companionState.stealth = false;
      this.companionState.drawerOpen = false;
    }
    this.syncCompanionSurface();
    this.state();
  }

  /** Re-derive the island projection after seeding offers/unread tasks directly on the fake. */
  refreshIslandSurface(): void {
    this.syncCompanionSurface();
    this.state();
  }

  private emitProactivity(): void {
    const snapshot = clone(this.proactivitySnapshot);
    for (const listener of [...this.proactivityListeners]) listener(clone(snapshot));
  }

  seedOffer(input: {
    taskId?: string | null;
    title: string;
    reason: string;
    preview?: string;
    category?: string;
    sourceKind?: OfferSourceKind;
    actions?: OfferAction[];
  }): OfferRecord {
    const taskId = input.taskId ?? null;
    const at = new Date().toISOString();
    const actions = input.actions?.length
      ? input.actions
      : [{
        id: 'open',
        label: '在任务里查看',
        kind: 'open_workbench' as const,
        taskId,
      }];
    const offer: OfferRecord = {
      id: uuid(),
      sourceKind: input.sourceKind ?? 'task_settled',
      dedupKey: `seed:${input.title}`,
      evidenceFingerprint: `fingerprint:${input.title}`,
      category: input.category ?? 'review',
      taskId,
      title: input.title,
      reason: input.reason,
      actions: clone(actions),
      preview: input.preview ?? '',
      invalidation: {
        expiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
        boundTaskId: taskId,
      },
      status: 'active',
      expiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
      surfacedAt: at,
      respondedAt: null,
      createdAt: at,
    };
    this.proactivitySnapshot = {
      ...this.proactivitySnapshot,
      activeOffers: [...this.proactivitySnapshot.activeOffers, offer],
    };
    this.syncCompanionSurface();
    this.emitProactivity();
    this.state();
    return clone(offer);
  }

  invalidateOffer(offerId: string): void {
    this.proactivitySnapshot = {
      ...this.proactivitySnapshot,
      activeOffers: this.proactivitySnapshot.activeOffers
        .filter(item => item.id !== offerId)
        .map(item => ({ ...item })),
    };
    this.syncCompanionSurface();
    this.emitProactivity();
    this.state();
  }

  private emitVoiceState(): VoiceStateSnapshot {
    const snapshot = clone(this.voiceState);
    for (const listener of [...this.voiceListeners]) listener(clone(snapshot));
    return snapshot;
  }
  private patchVoiceState(patch: Partial<VoiceStateSnapshot>): VoiceStateSnapshot {
    Object.assign(this.voiceState, clone(patch));
    this.setVoiceListeningActive(
      ['starting', 'listening', 'transcribing', 'replying', 'speaking'].includes(this.voiceState.phase)
      || (this.voiceState.phase === 'error' && Boolean(this.voiceState.error)),
    );
    return this.emitVoiceState();
  }
  emitVoiceDraft(draft: VoiceTranscriptDraftEvent): void {
    for (const listener of [...this.draftListeners]) listener(clone(draft));
  }

  installAsWindowGlobal(): () => void {
    const previous = Object.getOwnPropertyDescriptor(window, 'wick');
    Object.defineProperty(window, 'wick', { configurable: true, writable: true, value: this });
    return () => { if (previous) Object.defineProperty(window, 'wick', previous); else Reflect.deleteProperty(window, 'wick'); };
  }
  emitCompanionEvent(event: CompanionEvent): void { for (const listener of [...this.listeners]) listener(clone(event)); }
  private identifyPending(task: TaskSummary) {
    for (const entry of task.pending) {
      const subject = entry.plan ?? entry.request ?? entry.approval;
      if (subject) entry.interventionKey = interventionKey(entry.sessionId, subject);
    }
    if (task.latestRun && task.browserOutcomeUncertain) {
      task.reviewInterventionKey = interventionKey(task.latestRun.agentId, { reviewRunId: task.latestRun.id });
    }
  }
  seedTask(summary: Partial<TaskSummary>, detail?: Partial<TaskDetail>): TaskSummary {
    const id = summary.id ?? uuid(); const sessionId = summary.primarySessionId ?? uuid(); const at = new Date().toISOString();
    const task: TaskSummary = { id, primarySessionId: sessionId, title: '新任务', paused: false, archivedAt: null,
      createdAt: at, updatedAt: at, browserOutcomeReviewedRunId: null, home: false, status: 'idle', action: '', error: null, failure: null,
      latestRun: null, browserOutcomeUncertain: false, participants: [], pending: [], usage: null, ...clone(summary) };
    this.identifyPending(task);
    this.workspace.tasks.push(task);
    this.details.set(id, { task, messages: [], events: [], runs: [], messageCursor: 0, ...clone(detail ?? {}) });
    return clone(task);
  }
  seedPendingPairing(pairing: { requestId: string; browserId: string; browserName: string; code: string }): void {
    const now = Date.now(); this.browserTree.pendingPairings.push({ requestId: pairing.requestId, browserId: pairing.browserId,
      browserName: pairing.browserName, verificationCode: pairing.code, createdAt: now, expiresAt: now + 60000 });
  }
  setAgentState(patch: Partial<AgentState>): void { Object.assign(this.agentState, clone(patch)); }
  failLatestRun(taskId: string): void {
    this.setLatestRunStatus(taskId, 'failed');
  }
  commitLatestRunImages(taskId: string): void {
    const detail = this.detail(taskId);
    const run = detail.task.latestRun;
    if (!run?.imageIds?.length) return;
    for (const id of run.imageIds) this.stagedImages.delete(id);
    detail.events.push({
      id: detail.events.length + 1,
      agentId: detail.task.primarySessionId,
      runId: run.id,
      at: new Date().toISOString(),
      kind: 'status',
      text: '已附加图片',
      exitCode: 0,
      screenAttachments: run.imageIds.map(id => ({
        id,
        source: 'paste' as const,
        label: '已提交.png',
        mimeType: 'image/png' as const,
        path: `screen-${id}.png`,
        ephemeral: false,
      })),
    });
  }
  setLatestRunStatus(taskId: string, status: 'succeeded' | 'failed', emit = true): void {
    const detail = this.detail(taskId);
    if (detail.task.latestRun) detail.task.latestRun.status = status;
    detail.task.status = status;
    if (emit) this.sync('workspace');
  }
  setNextCallError(method: keyof WickApi, error: { code?: string; message: string }): void { this.errors.set(method, error); }
  recordCalls(method: keyof WickApi): unknown[][] { return (this.calls.get(method) ?? []).map(args => [...args]); }

  getWorkspace() {
    for (const task of this.workspace.tasks) this.identifyPending(task);
    return this.run('getWorkspace', [], () => clone(this.workspace));
  }
  seedHome(summary: Partial<TaskSummary> = {}): TaskSummary {
    const id = summary.id ?? uuid(); const sessionId = summary.primarySessionId ?? uuid(); const at = new Date().toISOString();
    const home: TaskSummary = { id, primarySessionId: sessionId, title: 'Wick · 专属对话', paused: false, archivedAt: null,
      createdAt: at, updatedAt: at, browserOutcomeReviewedRunId: null, home: true, status: 'idle', action: '', error: null, failure: null,
      latestRun: null, browserOutcomeUncertain: false, participants: [], pending: [], usage: null, ...clone(summary) };
    this.identifyPending(home);
    this.workspace.home = home;
    this.homeDetails.set(id, { home, messages: [], events: [], runs: [], taskRefs: [], messageCursor: 0 });
    return clone(home);
  }
  private homeDetail(): HomeDetail {
    const home = this.workspace.home;
    if (!home) throw Object.assign(new Error('Home 尚未创建。'), { code: 'WICK_404' });
    const detail = this.homeDetails.get(home.id);
    if (!detail) {
      const created: HomeDetail = { home, messages: [], events: [], runs: [], taskRefs: [], messageCursor: 0 };
      this.homeDetails.set(home.id, created);
      return created;
    }
    detail.home = home;
    return detail;
  }
  getHome(): Promise<HomeDetail> {
    try { return Promise.resolve(clone(this.homeDetail())); } catch (error) { return Promise.reject(error); }
  }
  sendHomeMessage(input: Parameters<WickApi['sendHomeMessage']>[0]) {
    return this.run('sendHomeMessage', [input], () => {
      const detail = this.homeDetail();
      const at = new Date().toISOString();
      const sessionId = detail.home.primarySessionId;
      const existing = detail.runs.find(run => run.requestId === input.requestId);
      if (existing) return clone(detail);
      const run = { id: uuid(), agentId: sessionId, senderAgentId: null, status: 'succeeded' as const,
        text: input.text, requestId: input.requestId, result: '完成', error: null, startedAt: at, finishedAt: at,
        ...(input.stagedImageIds?.length ? { imageIds: input.stagedImageIds } : {}) };
      detail.runs.unshift(run);
      detail.home.latestRun = { ...run };
      detail.home.status = 'succeeded';
      detail.home.updatedAt = at;
      detail.messages.push({ id: uuid(), role: 'user', text: input.text, at, senderAgentId: null, runId: run.id,
        sessionId, agentName: 'Wick', senderName: null });
      detail.events.push({ id: detail.events.length + 1, agentId: sessionId, runId: run.id, at, kind: 'status', text: '完成', exitCode: 0 });
      this.sync('workspace');
      return clone(detail);
    });
  }
  reassignContinuedTask(input: Parameters<WickApi['reassignContinuedTask']>[0]) {
    return this.run('reassignContinuedTask', [input], () => { throw Object.assign(new Error('没有可改派的任务。'), { code: 'WICK_404' }); });
  }
  getTask(input: Parameters<WickApi['getTask']>[0]) { return this.run('getTask', [input], () => clone(this.detail(input.taskId))); }
  createTask(input: Parameters<WickApi['createTask']>[0]) { return this.run('createTask', [input], () => {
    const existing = input.operationId && this.operations.get(input.operationId);
    const operationInput = JSON.stringify({ title: input.title, model: input.model });
    if (existing) {
      if (existing.input !== operationInput) throw Object.assign(new Error('请求内容不一致。'), { code: 'WICK_409' });
      return clone(this.task(existing.taskId));
    }
    const task = this.seedTask({ title: input.title });
    if (input.operationId) this.operations.set(input.operationId, { taskId: task.id, input: operationInput });
    this.sync('workspace'); return task;
  }); }
  renameTask(input: Parameters<WickApi['renameTask']>[0]) { return this.run('renameTask', [input], () => { const task = this.task(input.taskId); task.title = input.title; this.sync('workspace'); return clone(task); }); }
  archiveTask(input: Parameters<WickApi['archiveTask']>[0]) { return this.run('archiveTask', [input], () => { const task = this.task(input.taskId); task.archivedAt = input.archived ? new Date().toISOString() : null; this.sync('workspace'); return clone(task); }); }
  sendTaskMessage(input: Parameters<WickApi['sendTaskMessage']>[0]) { return this.run('sendTaskMessage', [input], () => {
    const key = `${input.taskId}:${input.requestId}`;
    const existing = this.submissions.get(key);
    if (existing) { if (existing.text !== input.text) throw Object.assign(new Error('请求内容不一致。'), { code: 'WICK_409' }); return { runId: existing.runId }; }
    if (needsBrowserOutcomeReview(this.task(input.taskId))) throw Object.assign(new Error('请先核对浏览器执行结果。'), { code: 'WICK_409' });
    const detail = this.detail(input.taskId); const runId = uuid(); const task = detail.task;
    detail.messages.push({ id: uuid(), role: 'user', text: input.text, at: new Date().toISOString(), senderAgentId: null, runId,
      sessionId: task.primarySessionId, agentName: 'Wick', senderName: null });
    detail.messageCursor = detail.messages.length;
    const runStatus = input.stagedImageIds?.length && this.completeImagesImmediately ? 'succeeded' as const : 'running' as const;
    const run = {
      id: runId, agentId: task.primarySessionId, senderAgentId: null, requestId: input.requestId,
      status: runStatus, text: input.text, result: runStatus === 'succeeded' ? '已完成' : null, error: null,
      startedAt: new Date().toISOString(), finishedAt: runStatus === 'succeeded' ? new Date().toISOString() : null,
      ...(input.stagedImageIds?.length ? { imageIds: input.stagedImageIds } : {}),
    };
    task.latestRun = run;
    task.browserOutcomeUncertain = false;
    detail.runs.unshift(run);
    task.status = runStatus; this.submissions.set(key, { text: input.text, runId }); this.sync('workspace'); return { runId };
  }); }
  getTaskSubmission(input: Parameters<WickApi['getTaskSubmission']>[0]) { return this.run('getTaskSubmission', [input], () => {
    const key = `${input.taskId}:${input.requestId}`;
    if (this.submission === 'applied' && !this.submissions.has(key)) {
      const detail = this.detail(input.taskId); const task = detail.task; const runId = uuid();
      const run = {
        id: runId, agentId: task.primarySessionId, senderAgentId: null, requestId: input.requestId,
        status: 'succeeded' as const, text: input.text, result: '已完成', error: null,
        startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
        ...(input.stagedImageIds?.length ? { imageIds: input.stagedImageIds } : {}),
      };
      task.latestRun = run; task.status = 'succeeded'; detail.runs.unshift(run);
      task.browserOutcomeUncertain = false;
      this.submissions.set(key, { text: input.text, runId });
    }
    return this.submission;
  }); }
  reviewBrowserOutcome(input: Parameters<WickApi['reviewBrowserOutcome']>[0]) { return this.run('reviewBrowserOutcome', [input], () => {
    const task = this.task(input.taskId);
    if (!needsBrowserOutcomeReview(task) || !task.latestRun || task.latestRun.id !== input.runId) throw Object.assign(new Error('当前没有待核对的浏览器动作结果。'), { code: 'WICK_409' });
    task.browserOutcomeReviewedRunId = task.latestRun.id; this.sync('workspace'); return clone(task);
  }); }
  pauseTask(input: Parameters<WickApi['pauseTask']>[0]) { return this.run('pauseTask', [input], () => { const task = this.task(input.taskId); task.status = 'paused'; task.paused = true; this.sync('workspace'); return clone(task); }); }
  cancelTask(input: Parameters<WickApi['cancelTask']>[0]) { return this.run('cancelTask', [input], () => { const task = this.task(input.taskId); task.status = 'cancelled'; this.sync('workspace'); return clone(task); }); }
  exitTask(input: Parameters<WickApi['exitTask']>[0]) { return this.run('exitTask', [input], () => { this.task(input.taskId); this.sync('workspace'); }); }
  deleteTask(input: Parameters<WickApi['deleteTask']>[0]) { return this.run('deleteTask', [input], () => { this.task(input.taskId); this.workspace.tasks = this.workspace.tasks.filter(task => task.id !== input.taskId); this.details.delete(input.taskId); this.sync('workspace'); }); }
  interveneTask(input: Parameters<WickApi['interveneTask']>[0]) { return this.run('interveneTask', [input], () => {
    const task = this.task(input.taskId);
    if (needsBrowserOutcomeReview(task)) throw Object.assign(new Error('请先核对浏览器执行结果。'), { code: 'WICK_409' });
    const runId = uuid();
    if (input.stagedImageIds?.length) {
      const detail = this.detail(input.taskId);
      const run = {
        id: runId, agentId: task.primarySessionId, senderAgentId: null, requestId: input.requestId,
        status: 'succeeded' as const, text: input.text, result: '已完成', error: null,
        startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), imageIds: input.stagedImageIds,
      };
      task.latestRun = run;
      task.browserOutcomeUncertain = false;
      detail.runs.unshift(run);
      task.status = 'succeeded';
    } else task.status = 'running';
    this.sync('workspace'); return { runId };
  }); }
  respondToTaskRequest(input: Parameters<WickApi['respondToTaskRequest']>[0]) { return this.run('respondToTaskRequest', [input], () => { const task = this.task(input.taskId); task.pending = task.pending.filter(item => item.sessionId !== input.sessionId || item.request?.requestId !== input.requestId); this.sync('workspace'); }); }
  respondToTaskPlan(input: Parameters<WickApi['respondToTaskPlan']>[0]) { return this.run('respondToTaskPlan', [input], () => { const task = this.task(input.taskId); task.pending = task.pending.filter(item => item.sessionId !== input.sessionId || item.plan?.planId !== input.planId || item.plan.revision !== input.revision); this.sync('workspace'); }); }
  respondToTaskApproval(input: Parameters<WickApi['respondToTaskApproval']>[0]) { return this.run('respondToTaskApproval', [input], () => { const task = this.task(input.taskId); task.pending = task.pending.filter(item => item.sessionId !== input.sessionId || item.approval?.approvalId !== input.approvalId); this.sync('workspace'); }); }
  openMaterial(input: Parameters<WickApi['openMaterial']>[0]) { return this.run('openMaterial', [input], () => {}); }
  listMaterials(input: Parameters<WickApi['listMaterials']>[0]): ReturnType<WickApi['listMaterials']> { return this.run('listMaterials', [input], () => []); }
  materialPanel(input: Parameters<WickApi['materialPanel']>[0]): ReturnType<WickApi['materialPanel']> {
    return this.run('materialPanel', [input], () => ({}));
  }
  getTaskScreenshot(input: Parameters<WickApi['getTaskScreenshot']>[0]) { return this.run('getTaskScreenshot', [input], () => { const image = this.screenshots.get(input.path); if (!image) throw Object.assign(new Error('截图不可用。'), { code: 'WICK_404' }); return image; }); }
  getScreenSettings() { return this.run('getScreenSettings', [], () => clone(this.screenSettings)); }
  setScreenSettings(input: ScreenSettingsPatch) { return this.run('setScreenSettings', [input], () => {
    this.screenSettings = clone({ ...this.screenSettings, ...input });
    this.sync('preferences');
    return clone(this.screenSettings);
  }); }
  getScreenPermission() { return this.run('getScreenPermission', [], () => this.screenPermission); }
  openScreenPermissionSettings() { return this.run('openScreenPermissionSettings', [], () => {}); }
  relaunchApp() { return this.run('relaunchApp', [], () => {}); }
  listScreenWindows() { return this.run('listScreenWindows', [], () => {
    if (this.screenPermission === 'denied') {
      throw Object.assign(
        new Error('需要屏幕录制权限。请在 macOS「系统设置 → 隐私与安全性 → 录屏与系统录音」中允许本应用（开发模式请允许启动终端或 Electron），然后重启 Wick 重试。'),
        { code: 'WICK_403' },
      );
    }
    return clone(this.screenWindows);
  }); }
  captureScreen(input: CaptureScreenInput) { return this.run('captureScreen', [input], () => {
    if (this.screenPermission === 'denied') {
      throw Object.assign(
        new Error('需要屏幕录制权限。请在 macOS「系统设置 → 隐私与安全性 → 录屏与系统录音」中允许本应用（开发模式请允许启动终端或 Electron），然后重启 Wick 重试。'),
        { code: 'WICK_403' },
      );
    }
    const window = input.mode === 'window' ? this.screenWindows.find(item => item.id === input.sourceId) : undefined;
    if (input.mode === 'window' && !window) throw Object.assign(new Error('目标窗口已关闭。'), { code: 'WICK_404' });
    return this.seedStagedImage({
      source: window ? 'window' : 'screen',
      label: window?.name ?? '光标所在屏幕',
    });
  }); }
  stageImageAttachment(input: StageImageAttachmentInput) { return this.run('stageImageAttachment', [input], () => this.seedStagedImage({
    source: input.source,
    label: input.label,
  })); }
  adoptStagedImages(input: { ids: string[]; discardIds: string[] }) {
    return this.run('adoptStagedImages', [input], () => {
      const read = (id: string) => {
        const image = this.stagedImages.get(id);
        if (!image) throw Object.assign(new Error('暂存图片不存在或已被发送。'), { code: 'WICK_404' });
        return image;
      };
      const images = input.ids.map(read);
      const discard = [...new Set(input.discardIds)].filter(id => !input.ids.includes(id));
      for (const id of discard) this.stagedImages.delete(id);
      return clone(images);
    });
  }
  discardStagedImage(input: { id: string }) { return this.run('discardStagedImage', [input], () => {
    this.stagedImages.delete(input.id);
  }); }
  getDesktopPermissions() { return this.run('getDesktopPermissions', [], () => clone(this.desktopPermissions)); }
  openAccessibilitySettings() { return this.run('openAccessibilitySettings', [], () => {}); }
  stopDesktopControl() { return this.run('stopDesktopControl', [], () => {
    this.stopDesktopControlCalls += 1;
    this.companionState.desktopControl = null;
    this.syncCompanionSurface();
    this.state();
    return true;
  }); }
  getPathForFile(file: File) { return (file as File & { path?: string }).path ?? file.name; }

  stageFileContext(input: { scope: string; taskId?: string; paths: string[] }): Promise<StagedFileContextResult> {
    return this.run('stageFileContext', [input], () => {
      if (input.paths.length > 20) throw Object.assign(new Error('单条消息最多附带 20 项本地文件。'), { code: 'WICK_400' });
      const result: StagedFileContextResult = { items: [], rejected: [] };
      for (const path of input.paths) {
        if (this.blockedFileContextPaths.has(path) || path.split('/').some(part => part === '.env' || part === 'id_rsa')) {
          result.rejected.push({ path, reason: '该路径属于凭据或敏感配置，已被安全边界阻止。' });
          continue;
        }
        const label = path.split('/').pop() || path;
        const item: StagedFileContextView = { id: uuid(), label, kind: 'file' };
        this.stagedFileContexts.set(item.id, item);
        result.items.push(item);
      }
      return clone(result);
    });
  }

  adoptFileContext(input: AdoptFileContextInput): Promise<StagedFileContextView[]> {
    return this.run('adoptFileContext', [input], () => {
      const items = input.ids.map(id => {
        const item = this.stagedFileContexts.get(id);
        if (!item) throw Object.assign(new Error('附带的本地文件已失效，请重新添加。'), { code: 'WICK_404' });
        return item;
      });
      for (const id of input.discardIds ?? []) if (!input.ids.includes(id)) this.stagedFileContexts.delete(id);
      return clone(items);
    });
  }

  discardFileContext(input: { id: string }) {
    return this.run('discardFileContext', [input], () => { this.stagedFileContexts.delete(input.id); });
  }

  async pickLocalFiles(input: PickLocalFilesInput) {
    const result = await this.stageFileContext({ scope: input.scope, ...(input.taskId ? { taskId: input.taskId } : {}), paths: this.pickedFileContextPaths });
    const images = this.pickedImageLabels.map(label => this.seedStagedImage({ source: 'picker', label }));
    return { ...result, ...(images.length ? { images } : {}) };
  }
  private syncSkillWorkspace() {
    this.workspace.skills = this.skillsState.skills
      .filter(skill => skill.enabled)
      .map(({ id, name, description }) => ({ id, name, description }));
  }
  getSkills() { return this.run('getSkills', [], () => clone(this.skillsState)); }
  addSkillDir(input: AddSkillDirInput) {
    return this.run('addSkillDir', [input], () => {
      const path = input.path ?? '/test/external-skills';
      if (!this.skillsState.externalDirs.some(directory => directory.path === path)) {
        this.skillsState.externalDirs.push({ id: uuid(), path, addedAt: new Date().toISOString() });
      }
      this.sync('workspace');
      return clone(this.skillsState);
    });
  }
  revokeSkillDir(input: RevokeSkillDirInput) {
    return this.run('revokeSkillDir', [input], () => {
      const exists = this.skillsState.externalDirs.some(directory => directory.id === input.dirId);
      if (!exists) throw Object.assign(new Error('找不到该外部技能目录。'), { code: 'WICK_404' });
      this.skillsState.externalDirs = this.skillsState.externalDirs.filter(directory => directory.id !== input.dirId);
      this.sync('workspace');
      return clone(this.skillsState);
    });
  }
  toggleSkill(input: ToggleSkillInput) {
    return this.run('toggleSkill', [input], () => {
      const skill = this.skillsState.skills.find(item => item.id === input.skillId);
      if (!skill) throw Object.assign(new Error('找不到该技能，可能已被移除。'), { code: 'WICK_404' });
      skill.enabled = input.enabled;
      this.syncSkillWorkspace();
      this.sync('workspace');
      return clone(this.skillsState);
    });
  }
  refreshSkills() {
    return this.run('refreshSkills', [], () => {
      this.sync('workspace');
      return clone(this.skillsState);
    });
  }

  getLocalCapabilitiesState() {
    return this.run('getLocalCapabilitiesState', [], () => clone(this.localCapabilities));
  }

  addFolderGrant(input: AddFolderGrantInput) {
    return this.run('addFolderGrant', [input], () => {
      const path = input.path ?? this.pickedFolderGrantPath;
      if (!path) return clone(this.localCapabilities);
      if (['/', '/Users', '/System', '/Library', '/Applications'].includes(path)) {
        throw Object.assign(new Error('该目录范围过大，不能授权为本地文件根目录。'), { code: 'WICK_400' });
      }
      if (this.localCapabilities.folderGrants.some(grant => grant.path === path)) {
        throw Object.assign(new Error('该文件夹已在授权列表中。'), { code: 'WICK_409' });
      }
      this.localCapabilities.folderGrants.push({
        id: uuid(), path, addedAt: new Date().toISOString(),
      });
      return clone(this.localCapabilities);
    });
  }

  setCommandsEnabled(input: SetCommandsEnabledInput) {
    return this.run('setCommandsEnabled', [input], () => {
      this.localCapabilities.commandsEnabled = input.enabled;
      return clone(this.localCapabilities);
    });
  }

  revokeFolderGrant(input: RevokeFolderGrantInput) {
    return this.run('revokeFolderGrant', [input], () => {
      const before = this.localCapabilities.folderGrants.length;
      this.localCapabilities.folderGrants = this.localCapabilities.folderGrants.filter(grant => grant.id !== input.grantId);
      if (this.localCapabilities.folderGrants.length === before) {
        throw Object.assign(new Error('找不到该文件夹授权，可能已经撤销。'), { code: 'WICK_404' });
      }
      return clone(this.localCapabilities);
    });
  }

  restoreFileBackup(input: RestoreFileBackupInput) {
    return this.run('restoreFileBackup', [input], (): RestoreFileBackupResult => {
      this.restoredBackups.push(input);
      return { path: `/Users/test/Projects/demo/notes.md`, sizeBytes: 12, restoredAt: new Date().toISOString() };
    });
  }

  revealLocalPath(input: RevealLocalPathInput) {
    return this.run('revealLocalPath', [input], () => { this.revealedPaths.push(input); });
  }

  async cognitionInspect() {
    return this.run('cognitionInspect', [], () => ({
      snapshot: clone(this.cognitionSnapshot), settings: clone(this.cognitionSettings),
    }));
  }

  async cognitionApplyAction(input: CognitionActionCommand): Promise<CognitionActionResult> {
    return this.run('cognitionApplyAction', [input], (): CognitionActionResult => {
      const snapshot = clone(this.cognitionSnapshot);
      const at = new Date().toISOString();
      if (input.action === 'remember') {
        const item = {
          id: uuid(), scope: input.scope, scopeKey: input.scopeKey ?? '', condition: input.condition ?? '',
          content: input.content, origin: 'explicit' as const,
          evidenceRefs: input.evidenceRef ? [input.evidenceRef] : [], expiresAt: input.expiresAt ?? null,
          version: 1, status: 'active' as const, createdAt: at, updatedAt: at,
        };
        snapshot.preferences.push(item);
        this.cognitionSnapshot = snapshot;
        return { ok: true, itemId: item.id, version: 1, snapshot: clone(snapshot) };
      }
      if (input.action === 'correct') {
        const index = snapshot.preferences.findIndex(item => item.id === input.id);
        const current = snapshot.preferences[index];
        if (!current) {
          return { ok: false, code: 'not_found', message: '找不到这条偏好。', snapshot };
        }
        if (current.version !== input.expectedVersion) {
          return { ok: false, code: 'version_conflict',
            message: '偏好已在对话中更新，已为你刷新最新内容。', snapshot };
        }
        const next = { ...current, scope: input.scope ?? current.scope,
          condition: input.condition ?? current.condition, content: input.content,
          origin: 'explicit' as const, version: current.version + 1, updatedAt: at };
        snapshot.preferences[index] = next;
        this.cognitionSnapshot = snapshot;
        return { ok: true, itemId: next.id, version: next.version, snapshot: clone(snapshot) };
      }
      if (input.action === 'retract') {
        snapshot.preferences = snapshot.preferences.filter(item =>
          input.id ? item.id !== input.id : !item.content.includes(input.topicSummary));
        this.cognitionSnapshot = snapshot;
        return { ok: true, snapshot: clone(snapshot) };
      }
      if (input.action === 'track_attention') {
        const item = {
          id: uuid(), summary: input.summary, dueAt: input.dueAt ?? null,
          linkedTaskIds: input.linkedTaskIds ?? [], evidenceRef: input.evidenceRef ?? null,
          version: 1, status: 'active' as const, createdAt: at, updatedAt: at,
        };
        snapshot.attentions.push(item);
        this.cognitionSnapshot = snapshot;
        return { ok: true, itemId: item.id, version: 1, snapshot: clone(snapshot) };
      }
      const index = snapshot.attentions.findIndex(item => item.id === input.id);
      const current = snapshot.attentions[index];
      if (!current) return { ok: false, code: 'not_found', message: '找不到这条关注。', snapshot };
      if (current.version !== input.expectedVersion) {
        return { ok: false, code: 'version_conflict',
          message: '关注已在别处更新，已为你刷新最新内容。', snapshot };
      }
      snapshot.attentions.splice(index, 1);
      this.cognitionSnapshot = snapshot;
      return { ok: true, itemId: current.id, version: current.version + 1, snapshot: clone(snapshot) };
    });
  }

  async cognitionUpdateSettings(input: CognitionSettingsPatch): Promise<CognitionSettings> {
    return this.run('cognitionUpdateSettings', [input], () => {
      this.cognitionSettings = { ...this.cognitionSettings, ...input };
      return clone(this.cognitionSettings);
    });
  }

  async cognitionTriggerDream(): Promise<DreamRunReport> {
    return this.run('cognitionTriggerDream', [], (): DreamRunReport => {
      const ranAt = new Date().toISOString();
      return {
        status: 'committed', ranAt, processedTurns: 2, addedInferred: 1,
        narrowedCount: 0, expiredCount: 0, discardedByTombstone: 0,
      };
    });
  }

  private external: ExternalState = {
    codex: { enabled: false, consentAcceptedAt: null }, developerToolOrder: ['wick', 'codex'], environment: null,
  };

  async externalSessionsRespondApproval(input: Parameters<WickApi['externalSessionsRespondApproval']>[0]) {
    return this.run('externalSessionsRespondApproval', [input], () => {});
  }
  async externalSessionsAck(input: Parameters<WickApi['externalSessionsAck']>[0]) {
    return this.run('externalSessionsAck', [input], () => {});
  }
  async externalSessionsList() {
    return this.run('externalSessionsList', [], () => []);
  }

  async externalSessionsContinue(input: Parameters<WickApi['externalSessionsContinue']>[0]) {
    return this.run('externalSessionsContinue', [input], () => ({ receiptState: 'running', deliveryMode: 'started' } as const));
  }
  async externalSessionsRetry(input: Parameters<WickApi['externalSessionsRetry']>[0]) {
    return this.run('externalSessionsRetry', [input], () => 'running' as const);
  }

  async externalSessionsOpenNative(input: { externalSessionId: string }): ReturnType<WickApi['externalSessionsOpenNative']> {
    return this.run('externalSessionsOpenNative', [input], () => ({ target: 'desktop' as const }));
  }

  async externalSessionsSetFollow(input: Parameters<WickApi['externalSessionsSetFollow']>[0]) {
    return this.run('externalSessionsSetFollow', [input], () => {});
  }

  async externalAgentsGetState() {
    return this.run('externalAgentsGetState', [], () => clone(this.external));
  }

  async externalAgentsUpdateSettings(input: ExternalUpdate) {
    return this.run('externalAgentsUpdateSettings', [input], () => {
      if (input.codex) this.external.codex = { ...this.external.codex, ...input.codex };
      if (input.developerToolOrder) this.external.developerToolOrder = input.developerToolOrder;
      this.external.environment = this.external.codex.enabled
        ? { version: '0.178.0', loggedIn: true, desktopInstalled: true } : null;
      return clone(this.external);
    });
  }

  async proactivityState(): Promise<ProactivityActiveState> {
    return this.run('proactivityState', [], () => clone(this.proactivitySnapshot));
  }

  async proactivityUpdateSettings(input: ProactivitySettingsPatch): Promise<ProactivitySettings> {
    return this.run('proactivityUpdateSettings', [input], () => {
      this.proactivitySettings = {
        ...this.proactivitySettings, ...input,
        sources: { ...this.proactivitySettings.sources, ...(input.sources ?? {}) },
      };
      return clone(this.proactivitySettings);
    });
  }

  async proactivityCancelCommitment(input: { commitmentId: string }): Promise<ProactivityActiveState> {
    return this.run('proactivityCancelCommitment', [input], () => {
      this.proactivitySnapshot = {
        ...this.proactivitySnapshot,
        activeCommitments: this.proactivitySnapshot.activeCommitments.filter(item => item.id !== input.commitmentId),
      };
      this.emitProactivity();
      return clone(this.proactivitySnapshot);
    });
  }

  async proactivityRespondOffer(input: { offerId: string; action: OfferResponseAction }): Promise<{
    snapshot: ProactivityActiveState;
    outcome: OfferHostOutcome;
  }> {
    return this.run('proactivityRespondOffer', [input], () => {
      const offer = this.proactivitySnapshot.activeOffers.find(item => item.id === input.offerId);
      if (!offer) throw Object.assign(new Error('找不到这条主动提醒。'), { code: 'WICK_404' });
      const action = input.action;
      let outcome: OfferHostOutcome = { kind: 'none' };
      const removeOffer = () => {
        this.proactivitySnapshot = {
          ...this.proactivitySnapshot,
          activeOffers: this.proactivitySnapshot.activeOffers.filter(item => item.id !== offer.id),
        };
      };
      if (action.kind === 'accept') {
        const selected = offer.actions.find(item => item.id === action.actionId) ?? offer.actions[0];
        if (!selected) throw Object.assign(new Error('这条提醒没有该动作。'), { code: 'INVALID_INPUT' });
        removeOffer();
        if (selected.kind === 'open_workbench') {
          outcome = {
            kind: 'navigation',
            taskId: selected.taskId ?? offer.taskId ?? '',
            offerId: offer.id,
            actionLabel: selected.label,
          };
        } else if (selected.kind === 'dispatch_home') {
          outcome = {
            kind: 'home_run',
            taskId: this.workspace.home?.id ?? '',
            runId: uuid(),
            offerId: offer.id,
            actionLabel: selected.label,
          };
        } else {
          outcome = {
            kind: 'task_run',
            taskId: selected.taskId ?? offer.taskId ?? '',
            runId: uuid(),
            offerId: offer.id,
            actionLabel: selected.label,
          };
        }
      } else if (action.kind === 'refine') {
        const selected = (action.actionId
          ? offer.actions.find(item => item.id === action.actionId)
          : undefined)
          ?? offer.actions.find(item => item.kind !== 'open_workbench')
          ?? offer.actions[0];
        outcome = {
          kind: 'refine',
          offerId: offer.id,
          actionId: selected?.id ?? null,
          actionLabel: selected?.label ?? null,
          text: selected?.prompt?.trim() || offer.preview.trim() || offer.reason,
          taskId: offer.taskId,
        };
      } else if (action.kind === 'dismissOnce' || action.kind === 'muteCategory') {
        removeOffer();
        if (action.kind === 'muteCategory') {
          this.proactivitySnapshot.activeMutes.push({
            id: uuid(),
            scopeKind: action.scopeKind,
            scopeKey: action.scopeKey,
            label: action.label,
            expiresAt: action.durationHours == null
              ? null
              : new Date(Date.now() + action.durationHours * 60 * 60_000).toISOString(),
            createdAt: new Date().toISOString(),
            revokedAt: null,
          });
        }
      }
      this.syncCompanionSurface();
      this.emitProactivity();
      this.state();
      return { snapshot: clone(this.proactivitySnapshot), outcome };
    });
  }

  async proactivityConsumeOffer(input: { offerId: string }): Promise<ProactivityActiveState> {
    return this.run('proactivityConsumeOffer', [input], () => {
      this.proactivitySnapshot = {
        ...this.proactivitySnapshot,
        activeOffers: this.proactivitySnapshot.activeOffers.filter(item => item.id !== input.offerId),
      };
      this.syncCompanionSurface();
      this.emitProactivity();
      this.state();
      return clone(this.proactivitySnapshot);
    });
  }

  async proactivityCreateMute(input: {
    scopeKind: MuteScopeKind; scopeKey: string; label: string; durationHours?: number | null;
  }): Promise<ProactivityActiveState> {
    return this.run('proactivityCreateMute', [input], () => {
      this.proactivitySnapshot.activeMutes.push({
        id: uuid(),
        scopeKind: input.scopeKind,
        scopeKey: input.scopeKey,
        label: input.label,
        expiresAt: input.durationHours == null
          ? null
          : new Date(Date.now() + input.durationHours * 60 * 60_000).toISOString(),
        createdAt: new Date().toISOString(),
        revokedAt: null,
      });
      this.emitProactivity();
      return clone(this.proactivitySnapshot);
    });
  }

  async proactivityRevokeMute(input: { muteId: string }): Promise<ProactivityActiveState> {
    return this.run('proactivityRevokeMute', [input], () => {
      this.proactivitySnapshot = {
        ...this.proactivitySnapshot,
        activeMutes: this.proactivitySnapshot.activeMutes.filter(item => item.id !== input.muteId),
      };
      this.emitProactivity();
      return clone(this.proactivitySnapshot);
    });
  }
  getUsage(input?: Parameters<WickApi['getUsage']>[0]) { return this.run('getUsage', input === undefined ? [] : [input], () => clone(this.usage)); }
  reportRendererEvent(input: Parameters<WickApi['reportRendererEvent']>[0]) { return this.run('reportRendererEvent', [input], () => {}); }
  getAgentState() { return this.run('getAgentState', [], () => clone(this.agentState)); }
  selectModel(input: Parameters<WickApi['selectModel']>[0]) { return this.run('selectModel', [input], () => {
    this.agentState.settings = clone(input);
    this.sync('agent');
    return clone(this.agentState);
  }); }
  selectTaskModel(input: Parameters<WickApi['selectTaskModel']>[0]) { return this.run('selectTaskModel', [input], () => {
    const task = this.task(input.taskId);
    this.sync('workspace');
    return clone(task);
  }); }
  refreshProviders() { return this.run('refreshProviders', [], () => { this.sync('agent'); return clone(this.agentState); }); }
  connectProvider(provider: string, authType: 'api_key' | 'oauth') { return this.run('connectProvider', [provider, authType], () => {
    this.agentState.authProvider = provider; this.agentState.auth = { state: 'running', message: '连接中', url: authType === 'oauth' ? 'https://example.org/auth' : null, code: null, prompt: null };
    this.sync('agent'); return clone(this.agentState);
  }); }
  replyProviderAuth(value: string) { return this.run('replyProviderAuth', [value], () => { this.agentState.auth = { state: 'succeeded', message: '已连接' }; this.sync('agent'); return clone(this.agentState); }); }
  cancelProviderAuth() { return this.run('cancelProviderAuth', [], () => { this.agentState.auth = { state: 'cancelled', message: '已取消' }; this.sync('agent'); return clone(this.agentState); }); }
  dismissProviderAuth() { return this.run('dismissProviderAuth', [], () => { this.agentState.auth = { state: 'idle' }; this.agentState.authProvider = null; this.sync('agent'); return clone(this.agentState); }); }
  disconnectProvider(provider: string) { return this.run('disconnectProvider', [provider], () => { const item = this.agentState.catalog.find(entry => entry.id === provider); if (item) item.configured = false; this.sync('agent'); return clone(this.agentState); }); }
  openProviderAuth(provider: string) { return this.run('openProviderAuth', [provider], () => {}); }
  testProviderConnection(input: Parameters<WickApi['testProviderConnection']>[0]) { return this.run('testProviderConnection', [input], () => {
    const supplier = this.agentState.catalog.find(item => item.id === input.provider);
    if (!supplier) return { ok: false, latencyMs: 12, message: '未找到所选供应商。' };
    if (!supplier.configured) return { ok: false, latencyMs: 12, message: '该供应商尚未完成账号或密钥认证。' };
    if (!supplier.models.some(m => m.id === input.model)) return { ok: false, latencyMs: 12, message: '模型目录中暂未找到所选模型。' };
    return { ok: true, latencyMs: 18, message: '连接正常，模型配置与认证可用。' };
  }); }
  revealAppDirectory(input: Parameters<WickApi['revealAppDirectory']>[0]) { return this.run('revealAppDirectory', [input], () => {}); }
  getBrowserTree() { return this.run('getBrowserTree', [], () => clone(this.browserTree)); }
  getBrowserBridgeInfo() { return this.run('getBrowserBridgeInfo', [], () => clone(this.browserBridgeInfo)); }
  respondBrowserPairing(input: Parameters<WickApi['respondBrowserPairing']>[0]) { return this.run('respondBrowserPairing', [input], () => {
    const pairing = this.browserTree.pendingPairings.find(item => item.requestId === input.requestId);
    this.browserTree.pendingPairings = this.browserTree.pendingPairings.filter(item => item.requestId !== input.requestId);
    if (pairing && input.approved) this.browserBridgeInfo.pairedBrowsers.push({ browserId: pairing.browserId, browserName: pairing.browserName, approvedAt: Date.now(), connected: true });
    this.sync('browser');
  }); }
  revokeBrowserPairing(input: Parameters<WickApi['revokeBrowserPairing']>[0]) { return this.run('revokeBrowserPairing', [input], () => { this.browserBridgeInfo.pairedBrowsers = this.browserBridgeInfo.pairedBrowsers.filter(item => item.browserId !== input.browserId); this.browserTree.browsers = this.browserTree.browsers.filter(item => item.browserId !== input.browserId); this.sync('browser'); }); }
  revealBrowserExtension() { return this.run('revealBrowserExtension', [], () => {}); }
  restartBrowserBridge() { return this.run('restartBrowserBridge', [], () => clone(this.browserBridgeInfo)); }
  focusBrowserTab(input: Parameters<WickApi['focusBrowserTab']>[0]) { return this.run('focusBrowserTab', [input], () => { this.sync('browser'); }); }
  openBrowserTab(input: Parameters<WickApi['openBrowserTab']>[0]) { return this.run('openBrowserTab', [input], () => { this.sync('browser'); return { tabId: 1 }; }); }
  getCompanionState() { return this.run('getCompanionState', [], () => clone(this.companionState)); }
  setCompanionStealth(input: Parameters<WickApi['setCompanionStealth']>[0]) { return this.run('setCompanionStealth', [input], () => {
    this.companionState.stealth = input.stealth;
    if (input.stealth) {
      this.hovering = false;
      this.dragInWakeZone = false;
    }
    this.syncCompanionSurface();
    return this.state();
  }); }
  setCompanionMousePassthrough(input: Parameters<WickApi['setCompanionMousePassthrough']>[0]) {
    return this.run('setCompanionMousePassthrough', [input], () => clone(this.companionState));
  }
  setCompanionHover(input: Parameters<WickApi['setCompanionHover']>[0]) { return this.run('setCompanionHover', [input], () => {
    this.hovering = input.hovering;
    this.syncCompanionSurface();
    return this.state();
  }); }
  setCompanionSurface(input: Parameters<WickApi['setCompanionSurface']>[0]) { return this.run('setCompanionSurface', [input], () => {
    this.syncCompanionSurface();
    const env = summarizeIslandEnvironment(this.workspace.tasks as IslandTaskSnapshot[], this.companionState.homeTaskId);
    if (input.action === 'show_item') {
      if (!selectedIslandCard(this.companionState.projection.groupedQueue, input)) return this.state();
      this.selectedItem = input;
      this.companionState.drawerOpen = false;
      this.companionState.previewTaskId = null;
      delete this.companionState.commandTaskId;
      this.syncCompanionSurface();
      return this.state();
    }
    this.selectedItem = undefined;
    if (input.clearUnreadTaskIds?.length && this.companionState.unreadTaskIds?.length) {
      const clearSet = new Set(input.clearUnreadTaskIds);
      const next = this.companionState.unreadTaskIds.filter(id => !clearSet.has(id));
      if (next.length) this.companionState.unreadTaskIds = next;
      else delete this.companionState.unreadTaskIds;
    }
    const explicitFocus = (input.action === 'open_drawer' || input.action === 'open_preview') && input.focus === true;
    if (explicitFocus) {
      this.dismissedPendingKeys.clear();
      if (this.companionState.stealth) this.companionState.stealth = false;
    }
    if (input.action === 'collapse') {
      const { focusCard, groupedQueue } = this.companionState.projection;
      if (focusCard?.kind === 'delivery') {
        this.collapsedDeliveries = new Map(groupedQueue.deliveries.map(card => [card.taskId, card.mergedOffer?.offerId]));
      }
      if (this.companionState.projection.focusCard?.kind === 'approval') {
        this.dismissedPendingKeys.add(this.companionState.projection.focusCard.interventionKey);
        this.lastPendingKey = env.pendingInterventionKey;
      }
      this.companionState.drawerOpen = false;
      this.companionState.previewTaskId = null;
      delete this.companionState.commandTaskId;
      this.draftDirty = false;
      this.hovering = false;
      this.dragInWakeZone = false;
    } else if (input.action === 'dismiss_delivery') {
      if (this.companionState.projection.focusCard?.kind === 'approval') {
        this.dismissedPendingKeys.add(this.companionState.projection.focusCard.interventionKey);
        this.lastPendingKey = env.pendingInterventionKey;
      }
      this.companionState.drawerOpen = false;
      this.companionState.previewTaskId = null;
      delete this.companionState.commandTaskId;
      this.hovering = false;
      this.dragInWakeZone = false;
      if (!input.clearUnreadTaskIds) {
        const taskId = this.companionState.projection.focusCard?.kind === 'delivery'
          ? this.companionState.projection.focusCard.taskId : null;
        if (taskId && this.companionState.unreadTaskIds?.length) {
          const next = this.companionState.unreadTaskIds.filter(id => id !== taskId);
          if (next.length) this.companionState.unreadTaskIds = next;
          else delete this.companionState.unreadTaskIds;
        }
      }
    } else if (input.action === 'open_preview') {
      this.companionState.drawerOpen = true;
      this.companionState.drawerTab = 'tasks';
      this.companionState.previewTaskId = input.taskId;
      this.dragInWakeZone = false;
      if (this.companionState.unreadTaskIds?.length) {
        const next = this.companionState.unreadTaskIds.filter(id => id !== input.taskId);
        if (next.length) this.companionState.unreadTaskIds = next;
        else delete this.companionState.unreadTaskIds;
      }
    } else {
      this.companionState.drawerOpen = true;
      this.companionState.drawerTab = input.tab ?? 'chat';
      this.dragInWakeZone = false;
      this.companionState.previewTaskId = null;
      if (input.taskId !== undefined) {
        if (this.companionState.drawerTab === 'chat') {
          if (input.taskId) this.companionState.commandTaskId = input.taskId;
          else delete this.companionState.commandTaskId;
        } else {
          this.companionState.previewTaskId = input.taskId;
        }
      }
      if (input.taskId && this.companionState.unreadTaskIds?.length) {
        const next = this.companionState.unreadTaskIds.filter(id => id !== input.taskId);
        if (next.length) this.companionState.unreadTaskIds = next;
        else delete this.companionState.unreadTaskIds;
      }
    }
    this.syncCompanionSurface();
    return this.state();
  }); }
  setCompanionHotkey(input: Parameters<WickApi['setCompanionHotkey']>[0]) { return this.run('setCompanionHotkey', [input], () => { this.companionState.hotkey = input.hotkey; return this.state(); }); }
  setCompanionDraftDirty(input: Parameters<WickApi['setCompanionDraftDirty']>[0]) { return this.run('setCompanionDraftDirty', [input], () => {
    this.draftDirty = input.dirty;
  }); }
  ackCompanionDelivery(input: Parameters<WickApi['ackCompanionDelivery']>[0]) { return this.run('ackCompanionDelivery', [input], () => {
    if (this.companionState.unreadTaskIds?.length) {
      const next = this.companionState.unreadTaskIds.filter(id => id !== input.taskId);
      if (next.length) this.companionState.unreadTaskIds = next;
      else delete this.companionState.unreadTaskIds;
    }
    this.syncCompanionSurface();
    return this.state();
  }); }
  setCompanionFocusTask(input: Parameters<WickApi['setCompanionFocusTask']>[0]) { return this.run('setCompanionFocusTask', [input], () => {
    this.focusedTaskId = input.taskId;
    if (input.taskId && this.companionState.unreadTaskIds?.length) {
      const next = this.companionState.unreadTaskIds.filter(id => id !== input.taskId);
      if (next.length) this.companionState.unreadTaskIds = next;
      else delete this.companionState.unreadTaskIds;
    }
    this.syncCompanionSurface();
  }); }
  collapseCompanionOffer(input: Parameters<WickApi['collapseCompanionOffer']>[0]) { return this.run('collapseCompanionOffer', [input], () => {
    if (!this.collapsedOfferIds.includes(input.offerId)) this.collapsedOfferIds = [...this.collapsedOfferIds, input.offerId];
    this.syncCompanionSurface();
    return this.state();
  }); }
  setAppPreferences(input: Parameters<WickApi['setAppPreferences']>[0]) { return this.run('setAppPreferences', [input], () => { Object.assign(this.companionState, input); const state = this.state(); this.sync('preferences'); return state; }); }
  openMainWindow(input?: Parameters<WickApi['openMainWindow']>[0]) { return this.run('openMainWindow', input ? [input] : [], () => {
    if (input?.taskId && this.companionState.unreadTaskIds?.length) {
      const next = this.companionState.unreadTaskIds.filter(id => id !== input.taskId);
      if (next.length) this.companionState.unreadTaskIds = next;
      else delete this.companionState.unreadTaskIds;
      this.syncCompanionSurface();
    }
    if (input) this.emitCompanionEvent({ kind: 'navigate', ...input, view: input.view ?? 'workbench' });
  }); }
  acknowledgeCompanionHandoff(input: { handoffId: string; ok?: boolean }) {
    return this.run('acknowledgeCompanionHandoff', [input], () => {
      this.emitCompanionEvent({ kind: 'handoff-ack', handoffId: input.handoffId, ok: input.ok });
    });
  }
  openExternalUrl(input: Parameters<WickApi['openExternalUrl']>[0]) { return this.run('openExternalUrl', [input], () => {
    const parsed = new URL(input.url);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
      throw Object.assign(new Error('仅支持打开安全的 HTTP/HTTPS 外部链接。'), { code: 'INVALID_INPUT' });
    }
  }); }
  onCompanionEvent(listener: (event: CompanionEvent) => void) {
    const calls = this.calls.get('onCompanionEvent') ?? []; calls.push([listener]); this.calls.set('onCompanionEvent', calls);
    const failure = this.errors.get('onCompanionEvent');
    if (failure) { this.errors.delete('onCompanionEvent'); throw Object.assign(new Error(failure.message), { code: failure.code }); }
    this.listeners.add(listener); return () => this.listeners.delete(listener);
  }
  getVoiceState() { return this.run('getVoiceState', [], () => clone(this.voiceState)); }
  setVoiceSettings(input: Parameters<WickApi['setVoiceSettings']>[0]) { return this.run('setVoiceSettings', [input], () => this.patchVoiceState({ settings: clone(input) })); }
  startVoiceCapture(input: Parameters<WickApi['startVoiceCapture']>[0]) { return this.run('startVoiceCapture', [input], () => this.patchVoiceState({
    phase: 'listening', target: clone(input.target), triggerMode: input.triggerMode ?? 'push_to_talk', error: null,
  })); }
  stopVoiceCapture() { return this.run('stopVoiceCapture', [], () => this.patchVoiceState({ phase: 'transcribing' })); }
  cancelVoiceCapture() { return this.run('cancelVoiceCapture', [], () => this.patchVoiceState({ phase: 'idle', target: null, triggerMode: null, partialTranscript: '', audioLevel: 0, error: null })); }
  stopVoicePlayback() { return this.run('stopVoicePlayback', [], () => this.patchVoiceState({ phase: 'idle', activeTtsTier: null })); }
  downloadVoiceModel(input: Parameters<WickApi['downloadVoiceModel']>[0]) { return this.run('downloadVoiceModel', [input], () => {
    this.voiceState.models[input.modelId] = { ...this.voiceState.models[input.modelId], status: 'downloading', progress: 0.5 };
    return this.emitVoiceState();
  }); }
  cancelVoiceModelDownload(input: Parameters<WickApi['cancelVoiceModelDownload']>[0]) { return this.run('cancelVoiceModelDownload', [input], () => {
    this.voiceState.models[input.modelId] = { ...voiceModel(input.modelId) };
    return this.emitVoiceState();
  }); }
  deleteVoiceModel(input: Parameters<WickApi['deleteVoiceModel']>[0]) { return this.run('deleteVoiceModel', [input], () => {
    this.voiceState.models[input.modelId] = { ...voiceModel(input.modelId) };
    return this.emitVoiceState();
  }); }
  requestVoicePermission() { return this.run('requestVoicePermission', [], () => {
    this.voiceState.permissions = { microphone: 'granted', speechRecognition: 'granted' };
    return this.emitVoiceState();
  }); }
  openVoicePermissionSettings(input: Parameters<WickApi['openVoicePermissionSettings']>[0]) { return this.run('openVoicePermissionSettings', [input], () => this.emitVoiceState()); }
  onVoiceState(listener: (state: VoiceStateSnapshot) => void) {
    const calls = this.calls.get('onVoiceState') ?? []; calls.push([listener]); this.calls.set('onVoiceState', calls);
    this.voiceListeners.add(listener); return () => this.voiceListeners.delete(listener);
  }
  onVoiceTranscriptDraft(listener: (draft: VoiceTranscriptDraftEvent) => void) {
    const calls = this.calls.get('onVoiceTranscriptDraft') ?? []; calls.push([listener]); this.calls.set('onVoiceTranscriptDraft', calls);
    this.draftListeners.add(listener); return () => this.draftListeners.delete(listener);
  }
  onProactivityChanged(listener: (state: ProactivityActiveState) => void) {
    const calls = this.calls.get('onProactivityChanged') ?? []; calls.push([listener]); this.calls.set('onProactivityChanged', calls);
    this.proactivityListeners.add(listener); return () => this.proactivityListeners.delete(listener);
  }
  async mcpList(): Promise<McpSnapshot> {
    return this.run('mcpList', [], () => clone(this.mcpState));
  }

  async mcpUpsert(input: McpUpsertInput): Promise<McpSnapshot> {
    return this.run('mcpUpsert', [input], () => {
      const existing = input.serverId ? this.mcpState.servers.find(server => server.id === input.serverId) : undefined;
      const transport = input.transport;
      const next: McpServerView = {
        id: existing?.id ?? uuid(),
        name: input.name,
        slug: existing?.slug ?? (input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'server'),
        transport: transport.transport === 'stdio'
          ? { transport: 'stdio', command: transport.command, args: [...transport.args], cwd: transport.cwd ?? null }
          : { transport: 'http', url: transport.url },
        envKeys: Object.keys(input.env ?? {}).map(key => ({ key, hasValue: true })),
        headerKeys: Object.keys(input.headers ?? {}).map(key => ({ key, hasValue: true })),
        enabled: false,
        status: 'unverified',
        connected: false,
        error: null,
        fingerprint: null,
        trustedAt: null,
        tools: [],
      };
      this.mcpState.servers = existing
        ? this.mcpState.servers.map(server => server.id === existing.id ? next : server)
        : [...this.mcpState.servers, next];
      this.mcpState.activeTools = this.mcpState.servers.reduce((count, server) => count + server.tools.filter(tool => tool.enabled).length, 0);
      this.sync('workspace');
      return clone(this.mcpState);
    });
  }

  async mcpImportJson(input: { json: string }): Promise<McpSnapshot> {
    return this.run('mcpImportJson', [input], () => {
      const parsed = JSON.parse(input.json) as { mcpServers?: Record<string, { command?: string; args?: string[]; url?: string }> };
      for (const [name, value] of Object.entries(parsed.mcpServers ?? {})) {
        this.mcpState.servers.push({
          id: uuid(), name, slug: `import_${this.mcpState.servers.length + 1}`,
          transport: value.url ? { transport: 'http', url: value.url }
            : { transport: 'stdio', command: value.command ?? 'node', args: value.args ?? [], cwd: null },
          envKeys: [], headerKeys: [], enabled: false, status: 'unverified', connected: false,
          error: null, fingerprint: null, trustedAt: null, tools: [],
        });
      }
      this.sync('workspace');
      return clone(this.mcpState);
    });
  }

  async mcpDelete(input: { serverId: string }): Promise<McpSnapshot> {
    return this.run('mcpDelete', [input], () => {
      this.mcpState.servers = this.mcpState.servers.filter(server => server.id !== input.serverId);
      this.mcpState.activeTools = this.mcpState.servers.reduce((count, server) => count + server.tools.filter(tool => tool.enabled).length, 0);
      this.sync('workspace');
      return clone(this.mcpState);
    });
  }

  async mcpTest(input: { serverId: string }): Promise<McpTestResult> {
    return this.run('mcpTest', [input], () => clone(this.mcpPreview));
  }

  async mcpTrustEnable(input: { serverId: string; expectedFingerprint: string }): Promise<McpSnapshot> {
    return this.run('mcpTrustEnable', [input], () => {
      this.mcpState.servers = this.mcpState.servers.map(server => server.id === input.serverId ? {
        ...server, enabled: true, status: 'trusted', fingerprint: input.expectedFingerprint,
        trustedAt: new Date().toISOString(), tools: clone(this.mcpPreview.tools),
      } : server);
      this.mcpState.activeTools = this.mcpState.servers.reduce((count, server) => count + server.tools.filter(tool => tool.enabled).length, 0);
      this.sync('workspace');
      return clone(this.mcpState);
    });
  }

  async mcpSetEnabled(input: { serverId: string; enabled: boolean }): Promise<McpSnapshot> {
    return this.run('mcpSetEnabled', [input], () => {
      this.mcpState.servers = this.mcpState.servers.map(server => server.id === input.serverId
        ? { ...server, enabled: input.enabled, connected: input.enabled ? server.connected : false,
          status: input.enabled && server.status === 'disabled' ? 'trusted' : server.status }
        : server);
      this.sync('workspace');
      return clone(this.mcpState);
    });
  }

  async mcpSetToolEnabled(input: { serverId: string; toolName: string; enabled: boolean }): Promise<McpSnapshot> {
    return this.run('mcpSetToolEnabled', [input], () => {
      this.mcpState.servers = this.mcpState.servers.map(server => server.id === input.serverId ? {
        ...server,
        tools: server.tools.map(tool => tool.name === input.toolName ? { ...tool, enabled: input.enabled } : tool),
      } : server);
      this.mcpState.activeTools = this.mcpState.servers.reduce((count, server) => count + server.tools.filter(tool => tool.enabled).length, 0);
      this.sync('workspace');
      return clone(this.mcpState);
    });
  }

  private seedStagedImage(input: Pick<StagedImageView, 'source' | 'label'>): StagedImageView {
    const image: StagedImageView = {
      id: uuid(),
      source: input.source,
      label: input.label,
      mimeType: 'image/png',
      previewDataUrl: 'data:image/png;base64,AA==',
      byteLength: 1,
    };
    this.stagedImages.set(image.id, image);
    return clone(image);
  }
}
