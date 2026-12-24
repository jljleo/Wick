import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import type { Store } from '../storage/store.ts';
import type { ExternalSession } from '../storage/external-session-contract.ts';
import {
  materialNotesSchema, materialSourceSchema, materialTextSchema,
  type MaterialAction, type MaterialEntry, type MaterialLayout, type MaterialSource, type MaterialView,
} from './material-contract.ts';

type Edit = Extract<MaterialAction, { action: 'save' | 'keep' | 'restore' }>;
type Rewrite = Extract<MaterialAction, { action: 'rewrite' }>;
type Owner = { sessionId: string; taskId: string; taskTitle: string; agentName: string };
type Document = Omit<MaterialView, keyof MaterialLayout>;
type Dependencies = {
  root: string;
  store: Store;
  codex(): Promise<ExternalSession[]>;
  screenshot(source: Extract<MaterialSource, { kind: 'image' }>): Promise<string>;
  checkScreenshot?(source: Extract<MaterialSource, { kind: 'image' }>): Promise<void>;
  rewrite(text: string, style: Rewrite['style'], owner: Owner, signal: AbortSignal): Promise<string>;
};
const recordSchema = z.object({
  source: materialSourceSchema, revision: z.number().int().positive(), updatedAt: z.iso.datetime(),
  kept: z.boolean(), text: materialTextSchema.optional(), notes: materialNotesSchema,
  history: z.array(z.object({
    version: z.number().int().nonnegative(), at: z.iso.datetime(), text: materialTextSchema,
  }).strict()).max(20),
}).strict();
type Saved = z.infer<typeof recordSchema>;

export function materialKey(source: MaterialSource) {
  return createHash('sha256').update(JSON.stringify(materialSourceSchema.parse(source))).digest('hex');
}

function checkRevision(doc: Document, revision: number) {
  if (doc.revision !== revision) throw new UserError('草稿已更新，请重新打开核对。', 409);
}

export function selectedText(doc: Document, range: Extract<MaterialAction, { action: 'rewrite' | 'quote' }>) {
  checkRevision(doc, range.revision);
  const selected = doc.text.slice(range.start, range.end);
  if (range.end > doc.text.length || !selected.trim()) throw new UserError('请重新选择有效文字。', 400);
  return selected;
}

export class MaterialLibrary {
  #deps: Dependencies;
  #writing = Promise.resolve();

  constructor(deps: Dependencies) { this.#deps = deps; }

  answer(title?: string) {
    const { workspace, agents } = this.#deps.store;
    const tasks = title ? workspace.workTasks().filter(task => !task.archivedAt && task.title === title) : [workspace.home()];
    const task = tasks.length === 1 ? tasks[0] : undefined;
    if (!task || task.archivedAt) return;
    const last = agents.latestMessage(task.primarySessionId);
    if (last?.role !== 'assistant' || !last.text.trim()) return;
    return { kind: 'message' as const, taskId: task.id, messageId: last.id };
  }

  async #resolve(source: MaterialSource, metadataOnly = false): Promise<{
    title: string; origin: string; original: string; image?: string; owner?: Owner;
  }> {
    if (source.kind === 'codex') {
      const session = (await this.#deps.codex()).find(item => item.externalSessionId === source.externalSessionId);
      const run = session?.dispatches.find(item => item.dispatchId === source.dispatchId && !item.superseded);
      const fact = run?.verification;
      if (session?.followState !== 'following' || !run?.externalTurnId || !fact || fact.pendingFollowup) {
        throw new UserError('这份 Codex 简报已不可用。', 403);
      }
      const blocks: [string, string[]][] = [
        ['未核实', fact.unverifiedGaps], ['需要你决定', fact.needsUserDecision], ['下一轮补充', fact.pendingNextTurnSupplements],
        ['要求', fact.requirements], ['Codex 自报', fact.reportedItems], ['执行证据支持', fact.verifiedItems],
      ];
      const current = session.lastVerifiedTurnId === run.externalTurnId && !session.activeTurnId && session.lastKnownStatus === 'completed';
      return {
        title: session.title, origin: current ? 'Codex · 核验简报' : 'Codex · 较早轮次简报',
        original: blocks.filter(([, items]) => items.length).map(([label, items]) =>
          label + '\n' + items.map(item => '• ' + item).join('\n')).join('\n\n'),
      };
    }
    const { store } = this.#deps;
    const task = store.workspace.task(source.taskId);
    if (task.archivedAt) throw new UserError('任务已归档，请先恢复任务。', 403);
    if (source.kind === 'image') {
      store.workspace.participant(task.id, source.sessionId);
      let image: string | undefined;
      if (metadataOnly && this.#deps.checkScreenshot) await this.#deps.checkScreenshot(source);
      else image = await this.#deps.screenshot(source);
      if (store.workspace.task(task.id).archivedAt) throw new UserError('任务已归档。', 403);
      return { title: task.title, origin: '原始图片', original: '', image };
    }
    const message = store.agents.messageById(source.messageId);
    const member = store.workspace.participant(task.id, message.sessionId);
    if (message.role === 'system' || !message.text.trim()) throw new UserError('该消息不能作为资料打开。', 400);
    const owner = { sessionId: message.sessionId, taskId: task.id, taskTitle: task.title, agentName: member.agent.name };
    const editable = message.role === 'assistant';
    return { title: task.title, original: message.text, origin: editable ? member.agent.name + ' · 草稿' : '你的原文',
      ...(editable ? { owner } : {}) };
  }

  async checkAccess(source: MaterialSource) {
    await this.#resolve(source, true);
  }

  async #checkRoot() {
    if (!(await lstat(this.#deps.root)).isDirectory()) throw new UserError('资料目录不可用。', 403);
  }

  async #saved(key: string): Promise<Saved | undefined> {
    const file = join(this.#deps.root, key + '.json');
    try {
      await this.#checkRoot();
      const info = await lstat(file);
      if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error();
      const saved = recordSchema.parse(JSON.parse(await readFile(file, 'utf8')));
      if (materialKey(saved.source) !== key) throw new Error();
      return saved;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new UserError('无法读取这份草稿，已保留原文件。', 409);
    }
  }

  async read(source: MaterialSource): Promise<Document> {
    const saved = await this.#saved(materialKey(source));
    const { owner, ...base } = await this.#resolve(source);
    return {
      ...base, editable: Boolean(owner), text: owner ? saved?.text ?? base.original : base.original,
      notes: saved?.notes ?? [], kept: saved?.kept ?? false, revision: saved?.revision ?? 0,
      history: owner ? saved?.history ?? [] : [],
    };
  }

  #serial<T>(fn: () => Promise<T>): Promise<T> {
    const operation = this.#writing.then(fn);
    this.#writing = operation.then(() => {}, () => {});
    return operation;
  }

  change(source: MaterialSource, action: Edit, signal?: AbortSignal) {
    return this.#serial(async () => {
      const doc = await this.read(source);
      checkRevision(doc, action.revision);
      const at = new Date().toISOString();
      const kept = action.action === 'keep' ? action.kept : doc.revision === 0 || doc.kept;
      let text = doc.text;
      let notes = doc.notes;
      if (action.action === 'restore') {
        const previous = doc.history.find(item => item.version === action.version);
        if (!previous) throw new UserError('找不到该历史版本。', 404);
        text = previous.text;
      } else if (action.action === 'save') {
        if (!doc.editable && action.text !== undefined) throw new UserError('原始资料只读，可添加批注。', 403);
        if (action.notes.some(note => note.region && !doc.image)) throw new UserError('仅图片支持区域批注。', 400);
        text = action.text ?? text;
        notes = action.notes;
      }
      const history = text === doc.text ? doc.history :
        [{ version: doc.revision, at, text: doc.text }, ...doc.history];
      // 留住首次编辑前的原文，其余位置按最近版本滚动。
      if (history.length > 20) history.splice(19, 1);
      const revision = doc.revision + 1;
      const payload = recordSchema.parse({
        source, revision, updatedAt: at, kept, notes, history,
        ...(doc.editable && text !== doc.original ? { text } : {}),
      });
      const root = this.#deps.root;
      const temp = join(root, randomUUID() + '.tmp');
      await mkdir(root, { recursive: true, mode: 0o700 });
      await this.#checkRoot();
      try {
        await writeFile(temp, JSON.stringify(payload), { mode: 0o600, flag: 'wx' });
        await this.checkAccess(source);
        signal?.throwIfAborted();
        await rename(temp, join(root, materialKey(source) + '.json'));
      } finally {
        await rm(temp, { force: true });
      }
      return { ...doc, text, notes, history, kept, revision };
    });
  }

  async rewrite(source: MaterialSource, input: Rewrite, signal: AbortSignal): Promise<{
    document?: Document; candidate?: string;
  }> {
    if (source.kind !== 'message') throw new UserError('只有 Wick 草稿支持改写。', 403);
    const { owner } = await this.#resolve(source);
    if (!owner) throw new UserError('原始资料不可改写。', 403);
    const doc = await this.read(source);
    const text = selectedText(doc, input);
    signal.throwIfAborted();
    const candidate = (await this.#deps.rewrite(text, input.style, owner, signal)).trim();
    signal.throwIfAborted();
    const latest = await this.read(source);
    checkRevision(latest, input.revision);
    if (!candidate || candidate.length > 100000 - doc.text.length + text.length) {
      throw new UserError('改写结果为空或过长，已保留当前稿。', 400);
    }
    if (input.style === 'alternative') return { candidate };
    if (candidate.length >= text.length) throw new UserError('这次没有改得更短，已保留当前稿。', 409);
    const changed = doc.text.slice(0, input.start) + candidate + doc.text.slice(input.end);
    return { document: await this.change(source, {
      action: 'save', revision: input.revision, text: changed, notes: doc.notes,
    }, signal) };
  }

  async #keys() {
    try {
      await this.#checkRoot();
      return (await readdir(this.#deps.root)).filter(file => /^[0-9a-f]{64}\.json$/.test(file))
        .map(file => file.slice(0, -5));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async list(query: string, open: MaterialSource[] = []): Promise<MaterialEntry[]> {
    const matches: MaterialEntry[] = [];
    const panels = new Map(open.map(source => [materialKey(source), source]));
    const needle = query.trim().toLowerCase();
    for (const key of new Set([...panels.keys(), ...await this.#keys()])) {
      try {
        const saved = await this.#saved(key);
        const source = panels.get(key) ?? (saved?.kept ? saved.source : undefined);
        if (!source) continue;
        const doc = await this.#resolve(source, true);
        const text = doc.owner ? saved?.text ?? doc.original : doc.original;
        const body = [text, ...(saved?.notes ?? []).map(note => note.body)].join(' ').trim();
        if (![doc.title, doc.origin, body].some(value => value.toLowerCase().includes(needle))) continue;
        matches.push({
          source, origin: doc.origin, title: doc.title, preview: body.slice(0, 120),
          kept: saved?.kept ?? false, updatedAt: saved?.updatedAt ?? '', open: panels.has(key),
        });
      } catch { /* Unreadable or revoked materials never produce even a stale preview. */ }
    }
    return matches.sort((a, b) => Number(b.open) - Number(a.open) || b.updatedAt.localeCompare(a.updatedAt));
  }

  prune() {
    return this.#serial(async () => {
      const tasks = new Set(this.#deps.store.workspace.tasks().map(task => task.id));
      for (const key of await this.#keys()) {
        const saved = await this.#saved(key).catch(() => undefined);
        if (saved && saved.source.kind !== 'codex' && !tasks.has(saved.source.taskId)) {
          await rm(join(this.#deps.root, key + '.json'), { force: true });
        }
      }
    });
  }
}
