import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { UserError } from '../storage/domain.ts';
import { BUILTIN_SKILL_CATALOG } from '../pi/agent-skills.ts';
import { DEFAULT_LOCAL_CAPABILITIES_SETTINGS } from './local-contract.ts';
import type { LocalCapabilitiesPreferences } from './local-preferences.ts';
import { PathBoundaryGuard } from './path-boundary.ts';
import {
  MAX_SKILL_DESCRIPTION_CHARS,
  MAX_SKILL_NAME_CHARS,
  MAX_SKILL_RESOURCE_BYTES,
  SKILL_ID_PATTERN,
  skillsStateSchema,
  type ExternalSkillDir,
  type SkillConflict,
  type SkillDiagnostic,
  type SkillSource,
  type SkillsState,
} from './skill-contract.ts';

const MAX_SKILL_BODY_CODE_POINTS = MAX_SKILL_RESOURCE_BYTES;
const MAX_RESOURCE_ENTRIES = 100;
const MAX_RESOURCE_DEPTH = 3;

type ParsedFrontmatter = {
  name: string;
  description: string;
  id: string | null;
  body: string;
};

type RegisteredSkill = {
  id: string;
  name: string;
  description: string;
  source: SkillSource;
  /** Stable diagnostic identity; built-ins use `builtin:<id>`. */
  sourcePath: string;
  /** Canonical skill directory for local/external entries; `null` for built-ins. */
  rootDirectory: string | null;
  body: string;
  enabled: boolean;
};

type Register = (skill: RegisteredSkill) => void;

function codePoints(value: string): number {
  return [...value].length;
}

function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value.at(-1);
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1).replace(/\\(["'\\])/g, '$1');
    }
  }
  return value;
}

/** Minimal `key: value` YAML subset: enough for SKILL.md, without a new parser dependency. */
export function parseSkillFrontmatter(raw: string):
  | { ok: true; parsed: ParsedFrontmatter }
  | { ok: false; message: string } {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') return { ok: false, message: 'SKILL.md 缺少 YAML frontmatter。' };
  let end = -1;
  for (let index = 1; index < lines.length; index++) {
    if (lines[index]?.trim() === '---') { end = index; break; }
  }
  if (end < 0) return { ok: false, message: 'SKILL.md frontmatter 未闭合。' };
  const fields = new Map<string, string>();
  for (let index = 1; index < end; index++) {
    const line = lines[index] ?? '';
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const match = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    // Non key/value lines belong to unsupported YAML structures; ignore them rather than crash.
    if (!match) continue;
    const key = match[1]!;
    const value = unquote(match[2]!.trim());
    if (['|', '>', '|-', '>-', '|+', '>+'].includes(value)) {
      return { ok: false, message: `SKILL.md 字段 ${key} 使用了暂不支持的 YAML 块语法。` };
    }
    if (fields.has(key)) return { ok: false, message: `SKILL.md frontmatter 字段重复：${key}。` };
    fields.set(key, value);
  }
  const body = lines.slice(end + 1).join('\n').replace(/^\n+/, '').trimEnd();
  return {
    ok: true,
    parsed: {
      name: (fields.get('name') ?? '').trim(),
      description: (fields.get('description') ?? '').trim(),
      id: fields.has('id') ? fields.get('id')!.trim() : null,
      body,
    },
  };
}

/**
 * Main-process dynamic Skill registry: read-only built-ins, Wick's `data/skills`
 * directory, then user-registered external read-only directories in configuration order.
 * Malformed entries are reported as diagnostics and skipped; conflicts never override the
 * higher-priority source (builtin > local > external configuration order).
 */
export class SkillRegistry {
  readonly #localRoot: string;
  readonly #preferences: LocalCapabilitiesPreferences;
  readonly #preferencesFile: string;
  readonly #guard: PathBoundaryGuard;
  #skillsById = new Map<string, RegisteredSkill>();
  #externalDirs: ExternalSkillDir[] = [];
  #conflicts: SkillConflict[] = [];
  #diagnostics: SkillDiagnostic[] = [];
  #serial: Promise<unknown> = Promise.resolve();

  constructor(input: { dataDirectory: string; preferences: LocalCapabilitiesPreferences; guard?: PathBoundaryGuard }) {
    this.#localRoot = join(input.dataDirectory, 'skills');
    this.#preferences = input.preferences;
    this.#preferencesFile = join(input.dataDirectory, 'local-capabilities.json');
    this.#guard = input.guard ?? new PathBoundaryGuard({ dataDirectory: input.dataDirectory });
    this.#seedBuiltins();
  }

  get localSkillsDirectory(): string { return this.#localRoot; }

  /** Re-scan every source; never throws for a missing or unreadable skill directory. */
  refresh(): Promise<SkillsState> {
    return this.#enqueue(() => this.#scan());
  }

  /** Synchronous snapshot for `workspace().skills` and `<runtime_context>`. */
  state(): SkillsState {
    return skillsStateSchema.parse({
      skills: [...this.#skillsById.values()].map(({ id, name, description, source, enabled }) =>
        ({ id, name, description, source, enabled })),
      externalDirs: this.#externalDirs,
      conflicts: this.#conflicts,
      diagnostics: this.#diagnostics,
      localSkillsDir: this.#localRoot,
    });
  }

  enabledSkills() {
    return [...this.#skillsById.values()].filter(skill => skill.enabled);
  }

  enabledIds(): string[] {
    return this.enabledSkills().map(skill => skill.id);
  }

  get(skillId: string): RegisteredSkill | null {
    return this.#skillsById.get(skillId) ?? null;
  }

  async setEnabled(skillId: string, enabled: boolean): Promise<SkillsState> {
    if (!this.#skillsById.has(skillId)) await this.refresh();
    if (!this.#skillsById.has(skillId)) throw new UserError('找不到该技能，可能已被移除。', 404);
    return this.#enqueue(async () => {
      const current = await this.#preferences.load();
      const disabled = new Set(current.disabledSkillIds);
      if (enabled) disabled.delete(skillId); else disabled.add(skillId);
      await this.#preferences.set({ disabledSkillIds: [...disabled].sort() });
      return this.#scan();
    });
  }

  /** Canonicalizes and validates every directory before persisting the whole batch in one write. */
  async addExternalDirs(paths: string[]): Promise<SkillsState> {
    const candidates: ExternalSkillDir[] = [];
    for (const raw of paths) {
      if (!raw.trim()) throw new UserError('技能目录路径无效。', 400);
      const target = await this.#guard.canonicalizeTarget(raw).catch(() => null);
      if (!target?.exists || !target.isDirectory) {
        throw new UserError('选择的技能目录不存在或不是文件夹。', 400);
      }
      this.#guard.assertNotHardBlocked(target.canonicalPath);
      if (this.#guard.isWithinRoot(target.canonicalPath, this.#localRoot)) {
        throw new UserError('本机技能目录无需重复添加。', 400);
      }
      candidates.push({ id: randomUUID(), path: target.canonicalPath, addedAt: new Date().toISOString() });
    }
    return this.#enqueue(async () => {
      const current = await this.#preferences.load();
      const existing = new Set(current.externalSkillDirs.map(item => item.path));
      const added = candidates.filter(candidate => !existing.has(candidate.path));
      if (added.length) {
        await this.#preferences.set({ externalSkillDirs: [...current.externalSkillDirs, ...added] });
      }
      return this.#scan();
    });
  }

  async revokeExternalDir(dirId: string): Promise<SkillsState> {
    return this.#enqueue(async () => {
      const current = await this.#preferences.load();
      if (!current.externalSkillDirs.some(item => item.id === dirId)) {
        throw new UserError('找不到该外部技能目录。', 404);
      }
      await this.#preferences.set({
        externalSkillDirs: current.externalSkillDirs.filter(item => item.id !== dirId),
      });
      return this.#scan();
    });
  }

  async listResources(skillId: string): Promise<string[]> {
    const skill = this.get(skillId);
    if (!skill) throw new UserError('找不到该技能，可能已被移除。', 404);
    if (!skill.rootDirectory) return [];
    const root = skill.rootDirectory;
    const found: string[] = [];
    const walk = async (directory: string, depth: number): Promise<void> => {
      if (depth > MAX_RESOURCE_DEPTH || found.length >= MAX_RESOURCE_ENTRIES) return;
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => null);
      if (!entries) return;
      entries.sort((left, right) => left.name.localeCompare(right.name));
      for (const entry of entries) {
        if (found.length >= MAX_RESOURCE_ENTRIES) break;
        const absolute = join(directory, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) { await walk(absolute, depth + 1); continue; }
        if (!entry.isFile()) continue;
        const resourcePath = relative(root, absolute).split(sep).join('/');
        if (resourcePath === 'SKILL.md') continue;
        try { this.#guard.assertNotHardBlocked(absolute); } catch { continue; }
        found.push(resourcePath);
      }
    };
    await walk(root, 1);
    return found.sort();
  }

  /** Reads one relative read-only resource with the shared path boundary and 256 KiB cap. */
  async readResource(skillId: string, rawPath: string): Promise<{
    content: string; truncated: boolean; bytes: number;
  }> {
    const skill = this.get(skillId);
    if (!skill) throw new UserError('找不到该技能，可能已被移除。', 404);
    if (!skill.rootDirectory) throw new UserError('内置技能没有可读取的资料文件。', 404);
    const resourcePath = rawPath.trim();
    const segments = resourcePath.split('/');
    if (!resourcePath || resourcePath.includes('\0') || resourcePath.includes('\\')
      || isAbsolute(resourcePath) || /^[A-Za-z]:[\\/]/.test(resourcePath)
      || segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
      throw new UserError('技能资料路径必须是技能目录内的相对路径。', 403);
    }
    const candidate = join(skill.rootDirectory, ...segments);
    const canonical = await this.#guard.canonicalizeTarget(candidate).catch(() => null);
    if (!canonical) throw new UserError('该技能资料路径无效。', 403);
    this.#guard.assertNotHardBlocked(canonical.canonicalPath);
    if (!this.#guard.isWithinRoot(canonical.canonicalPath, skill.rootDirectory)) {
      throw new UserError('技能资料不得指向技能目录之外。', 403);
    }
    if (!canonical.exists || canonical.isDirectory) throw new UserError('找不到该技能资料。', 404);
    const info = await lstat(canonical.canonicalPath).catch(() => null);
    if (!info?.isFile()) throw new UserError('该技能资料不是普通文件。', 404);
    const buffer = await readFile(canonical.canonicalPath).catch(() => {
      throw new UserError('技能资料无法读取。', 404);
    });
    if (buffer.subarray(0, 8192).includes(0)) {
      throw new UserError('该技能资料是二进制文件，不能作为只读说明读取。', 415);
    }
    const truncated = buffer.length > MAX_SKILL_RESOURCE_BYTES;
    const slice = truncated ? buffer.subarray(0, MAX_SKILL_RESOURCE_BYTES) : buffer;
    return {
      content: `${slice.toString('utf8')}${truncated ? '\n\n[内容超过 256 KiB，已截断]' : ''}`,
      truncated,
      bytes: buffer.length,
    };
  }

  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.#serial.catch(() => {}).then(operation);
    this.#serial = next.then(() => {}, () => {});
    return next;
  }

  #seedBuiltins(): void {
    for (const item of BUILTIN_SKILL_CATALOG) {
      this.#skillsById.set(item.id, {
        id: item.id, name: item.name, description: item.description,
        source: 'builtin', sourcePath: `builtin:${item.id}`, rootDirectory: null,
        body: item.content, enabled: true,
      });
    }
  }

  async #scan(): Promise<SkillsState> {
    const diagnostics: SkillDiagnostic[] = [];
    const conflicts: SkillConflict[] = [];
    let settings = structuredClone(DEFAULT_LOCAL_CAPABILITIES_SETTINGS);
    try {
      settings = await this.#preferences.load();
    } catch {
      // Preserve the corrupt file; expose a diagnostic and keep the built-in baseline usable.
      diagnostics.push({
        path: this.#preferencesFile,
        message: '本地能力设置读取失败，技能索引仅保留内置基线。',
      });
    }
    const disabled = new Set(settings.disabledSkillIds);
    const byId = new Map<string, RegisteredSkill>();
    const register: Register = skill => {
      // Don't silently activate an external file previously shadowed by a built-in.
      if (skill.id === 'browser-use' || skill.id === 'planning') {
        diagnostics.push({ path: skill.sourcePath, message: `旧版内置技能 ID「${skill.id}」已停用，请更换 ID 后重新加载。` });
        return;
      }
      const kept = byId.get(skill.id);
      if (kept) {
        conflicts.push({
          skillId: skill.id, keptSource: kept.source, keptPath: kept.sourcePath,
          skippedPath: skill.sourcePath,
        });
        return;
      }
      byId.set(skill.id, { ...skill, enabled: !disabled.has(skill.id) });
    };
    this.#seedBuiltinsInto(register);
    await this.#scanRoot(this.#localRoot, 'local', diagnostics, register);
    for (const directory of settings.externalSkillDirs) {
      await this.#scanRoot(directory.path, 'external', diagnostics, register);
    }
    this.#skillsById = byId;
    this.#externalDirs = settings.externalSkillDirs;
    this.#conflicts = conflicts;
    this.#diagnostics = diagnostics;
    return this.state();
  }

  #seedBuiltinsInto(register: Register): void {
    for (const item of BUILTIN_SKILL_CATALOG) {
      register({
        id: item.id, name: item.name, description: item.description,
        source: 'builtin', sourcePath: `builtin:${item.id}`, rootDirectory: null,
        body: item.content, enabled: true,
      });
    }
  }

  async #scanRoot(root: string, source: SkillSource, diagnostics: SkillDiagnostic[], register: Register) {
    if (source === 'local') await mkdir(root, { recursive: true, mode: 0o700 }).catch(() => {});
    const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      diagnostics.push({
        path: root,
        message: error?.code === 'ENOENT' ? '技能目录不存在或不可读。' : '技能目录无法读取。',
      });
      return null;
    });
    if (!entries) return;
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const directory = join(root, entry.name);
      if (entry.isSymbolicLink()) {
        diagnostics.push({ path: directory, message: '符号链接技能目录已跳过。' });
        continue;
      }
      if (!entry.isDirectory()) continue;
      await this.#loadSkillDirectory(directory, entry.name, source, diagnostics, register);
    }
  }

  async #loadSkillDirectory(
    directory: string, slug: string, source: SkillSource,
    diagnostics: SkillDiagnostic[], register: Register,
  ): Promise<void> {
    const file = join(directory, 'SKILL.md');
    let raw: string;
    try {
      const info = await lstat(file);
      if (!info.isFile() || info.isSymbolicLink()) {
        diagnostics.push({ path: file, message: 'SKILL.md 必须是普通文件。' });
        return;
      }
      raw = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        diagnostics.push({ path: file, message: 'SKILL.md 无法读取。' });
      }
      return;
    }
    const result = parseSkillFrontmatter(raw);
    if (!result.ok) { diagnostics.push({ path: file, message: result.message }); return; }
    const { name, description, id } = result.parsed;
    if (codePoints(name) < 1 || codePoints(name) > MAX_SKILL_NAME_CHARS) {
      diagnostics.push({ path: file, message: `SKILL.md 的 name 必须为 1–${MAX_SKILL_NAME_CHARS} 个字符。` });
      return;
    }
    if (codePoints(description) < 1 || codePoints(description) > MAX_SKILL_DESCRIPTION_CHARS) {
      diagnostics.push({ path: file, message: `SKILL.md 的 description 必须为 1–${MAX_SKILL_DESCRIPTION_CHARS} 个字符。` });
      return;
    }
    const resolvedId = id ?? slug;
    if (!SKILL_ID_PATTERN.test(resolvedId)) {
      diagnostics.push({
        path: file,
        message: id === null
          ? '技能目录名不是合法的 id（仅允许 [a-z0-9][a-z0-9-_]{0,79}），请补充 frontmatter id。'
          : 'SKILL.md 的 id 必须是 [a-z0-9][a-z0-9-_]{0,79}。',
      });
      return;
    }
    const canonical = await this.#guard.canonicalizeTarget(directory).catch(() => null);
    if (!canonical?.exists || !canonical.isDirectory) {
      diagnostics.push({ path: directory, message: '技能目录无法解析。' });
      return;
    }
    const body = result.parsed.body;
    const bodyCodePoints = codePoints(body);
    register({
      id: resolvedId, name, description, source, sourcePath: file,
      rootDirectory: canonical.canonicalPath,
      body: bodyCodePoints > MAX_SKILL_BODY_CODE_POINTS
        ? `${[...body].slice(0, MAX_SKILL_BODY_CODE_POINTS).join('')}\n\n[技能正文超过 256 KiB，已截断]`
        : body,
      enabled: true,
    });
  }
}
