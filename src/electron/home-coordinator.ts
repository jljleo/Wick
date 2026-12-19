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
  }) {
    this.ensureMigrated();
    const auto = this.#autoContext;
    const result = await this.#lead.sendHomeMessage({
      text: input.text,
      requestId: input.requestId,
      target: input.target,
      stagedImageIds: input.stagedImageIds,
      stagedFileContextIds: input.stagedFileContextIds,
      resolveAutoContext: auto && (() => auto.apply({
        surface: input.surface ?? 'island_text', stagedImageIds: input.stagedImageIds,
      })),
    });
    return {
      detail: this.getHomeDetail(),
      ...(result.externalReceipts.length ? { externalReceipts: result.externalReceipts } : {}),
      receipts: result.receipts, reply: result.run.result ?? '', runId: result.run.id,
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
  sendHomeMessage: HomeCoordinator['sendHomeMessage'];
  reassignContinuedTask(input: { dispatchId: string }): Promise<{ task: TaskSummary; home: HomeDetail }>;
}
