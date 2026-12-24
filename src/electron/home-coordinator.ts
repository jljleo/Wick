import type { BrowserTargetContext, Workbench } from '../core/workbench.ts';
import { forbidsScreenContext, requestsCurrentScreen, type AutoContextEntrySurface, type AutoContextSubmitter } from '../screen/auto-context.ts';
import type { HomeDetail, TaskSummary } from '../storage/workspace-contract.ts';

type HomeBrowserTargetInput = BrowserTargetContext | (() => BrowserTargetContext | undefined);

function textOnlyFollowup(text: string) {
  if (forbidsScreenContext(text)) return true;
  if (requestsCurrentScreen(text)) return false;
  return /^(?:请|帮我|这次|再|只|记得|\s)*(?:补充|追加|不要|不能|禁止|不许|别(?:改|动|碰|提交)|只能|只允许)/u.test(text)
    || /(?:任务|执行|查询|查一下|看看|目前|现在|当前|什么|^)(?:的)?(?:进度|状态)|(?:修好|完成|处理好|改好|做完|结束)了?[吗没]|打开\s*(?:刚才|之前|上次)|打开.{0,16}(?:会话|线程)/u.test(text);
}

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
    const skipScreen = textOnlyFollowup(input.text);
    if (skipScreen) this.#autoContext?.clearSummonTarget?.();
    const auto = skipScreen ? undefined : this.#autoContext;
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
