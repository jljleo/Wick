import type { Workbench } from '../core/workbench.ts';
import type { HomeDetail, TaskSummary } from '../storage/workspace-contract.ts';

/** Host-side owner of Home lifecycle; keeps window state out of the Workbench. */
export class HomeCoordinator {
  readonly #lead: Workbench;
  readonly #legacyHomeTaskId: () => string | null | undefined;
  readonly #onMigrated: (taskId: string) => void;

  constructor(input: {
    lead: Workbench;
    legacyHomeTaskId: () => string | null | undefined;
    onMigrated: (taskId: string) => void;
  }) {
    this.#lead = input.lead;
    this.#legacyHomeTaskId = input.legacyHomeTaskId;
    this.#onMigrated = input.onMigrated;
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

  async sendHomeMessage(input: { text: string; requestId?: string; stagedImageIds?: string[] }): Promise<{
    detail: HomeDetail;
    dispatchedTaskIds: string[];
    continuedTaskId: string | null;
  }> {
    this.ensureMigrated();
    const result = await this.#lead.sendHomeMessage(input);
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
  sendHomeMessage(input: { text: string; requestId?: string; stagedImageIds?: string[] }): Promise<{
    detail: HomeDetail;
    dispatchedTaskIds: string[];
    continuedTaskId: string | null;
  }>;
  reassignContinuedTask(input: { dispatchId: string }): Promise<{ task: TaskSummary; home: HomeDetail }>;
}
