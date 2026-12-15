import type { BrowserTargetContext, Workbench } from '../core/workbench.ts';
import type { AutoContextEntrySurface, AutoContextSubmitter } from '../screen/auto-context.ts';
import type { HomeDetail, TaskSummary } from '../storage/workspace-contract.ts';

type HomeBrowserTargetInput = BrowserTargetContext | (() => BrowserTargetContext | undefined);

/** Host-side owner of Home lifecycle; keeps window state out of the Workbench. */
export class HomeCoordinator {
  readonly #lead: Workbench;
  readonly #legacyHomeTaskId: () => string | null | undefined;
  readonly #onMigrated: (taskId: string) => void;
  readonly #autoContext: AutoContextSubmitter | undefined;

  constructor(input: {
    lead: Workbench;
    legacyHomeTaskId: () => string | null | undefined;
    onMigrated: (taskId: string) => void;
    autoContext?: AutoContextSubmitter;
  }) {
    this.#lead = input.lead;
    this.#legacyHomeTaskId = input.legacyHomeTaskId;
    this.#onMigrated = input.onMigrated;
    this.#autoContext = input.autoContext;
  }

  ensureMigrated(): TaskSummary {
    const legacy = this.#legacyHomeTaskId();
    const home = this.#lead.ensureHome(legacy);
    if (home.id !== legacy) this.#onMigrated(home.id);
    return home;
  }

  getHomeDetail(): HomeDetail {
    this.ensureMigrated();
    const detail = this.#lead.getHome();
    if (!detail) throw new Error('Home 尚未创建。');
    return detail;
  }

  async sendHomeMessage(input: {
    text: string; requestId?: string; target?: HomeBrowserTargetInput;
    stagedImageIds?: string[]; stagedFileContextIds?: string[];
    surface?: AutoContextEntrySurface;
  }): Promise<{
    detail: HomeDetail;
    dispatchedTaskIds: string[];
    continuedTaskId: string | null;
  }> {
    this.ensureMigrated();
    const auto = await this.#autoContext?.apply({
      surface: input.surface ?? 'island_text',
      stagedImageIds: input.stagedImageIds,
    });
    const result = await this.#lead.sendHomeMessage({
      text: input.text,
      requestId: input.requestId,
      target: input.target,
      stagedImageIds: auto?.stagedImageIds ?? input.stagedImageIds,
      stagedFileContextIds: input.stagedFileContextIds,
      autoRuntimeContext: auto?.runtimeContextBlock ?? undefined,
    });
    return {
      detail: this.getHomeDetail(),
      dispatchedTaskIds: result.dispatchedTaskIds,
      continuedTaskId: result.continuedTaskId,
    };
  }

  async reassignContinuedTask(input: { dispatchId: string }): Promise<{ task: TaskSummary; home: HomeDetail }> {
    this.ensureMigrated();
    const result = await this.#lead.reassignContinuedTask(input);
    return result;
  }
}

export interface HomeCoordinatorPort {
  ensureMigrated(): TaskSummary;
  getHomeDetail(): HomeDetail;
  sendHomeMessage(input: {
    text: string; requestId?: string; target?: HomeBrowserTargetInput;
    stagedImageIds?: string[]; stagedFileContextIds?: string[];
    surface?: AutoContextEntrySurface;
  }): Promise<{
    detail: HomeDetail;
    dispatchedTaskIds: string[];
    continuedTaskId: string | null;
  }>;
  reassignContinuedTask(input: { dispatchId: string }): Promise<{ task: TaskSummary; home: HomeDetail }>;
}
