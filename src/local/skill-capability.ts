import type { CapabilityAdapter, CapabilityOutcome, CapabilityRun } from '../core/capability-hub.ts';
import { UserError } from '../storage/domain.ts';
import {
  MAX_SKILL_CATALOG_CHARS,
  SKILL_CAPABILITY_ID,
  loadSkillActionSchema,
} from './skill-contract.ts';
import type { SkillRegistry } from './skill-registry.ts';

const CATALOG_HEADER = '可用技能（按需用 load_skill 读取；技能只提供方法，不授予工具、目录写权限或审批豁免）：';
const MAX_CATALOG_DESCRIPTION_CHARS = 160;
const MAX_SKILL_RESOURCE_PATH_CHARS = 500;

/** Third-party metadata is untrusted data: never let it open/close the runtime-context wrapper. */
function catalogValue(value: string, maxChars: number): string {
  const flat = value.replace(/[\r\n]+/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
  const points = [...flat];
  return points.length > maxChars ? `${points.slice(0, maxChars).join('')}…` : flat;
}

export interface SkillCapabilityOptions {
  registry: SkillRegistry;
  /** Home sessions never see the skill catalog; defaults to treating every session as Task. */
  isHomeSession?: (sessionId: string) => boolean;
}

/**
 * Task-only capability that proxies `load_skill` to the main-process registry. A Skill can only
 * return read-only text: it never changes the tool list, grants, command approval or sandbox.
 */
export class SkillCapability implements CapabilityAdapter {
  readonly id = SKILL_CAPABILITY_ID;
  readonly #registry: SkillRegistry;
  readonly #isHomeSession: (sessionId: string) => boolean;

  constructor(input: SkillCapabilityOptions) {
    this.#registry = input.registry;
    this.#isHomeSession = input.isHomeSession ?? (() => false);
  }

  async execute(run: CapabilityRun, payload: unknown): Promise<CapabilityOutcome> {
    run.signal.throwIfAborted();
    if (run.role === 'home') throw new UserError('专属对话不能加载技能，请在后台任务中使用。', 403);
    if (run.role !== 'task') throw new UserError('当前角色无权读取技能。', 403);
    if (!run.active()) throw new UserError('当前任务已结束。', 409);
    let action;
    try {
      action = loadSkillActionSchema.parse(payload);
    } catch {
      throw new UserError('技能读取参数无效。', 400);
    }
    const skill = this.#registry.get(action.skillId);
    if (!skill) throw new UserError('找不到该技能，可能已被移除。', 404);
    if (!skill.enabled) throw new UserError('该技能已被禁用。', 403);
    if (!action.resourcePath) {
      const resources = await this.#registry.listResources(skill.id);
      return {
        event: null,
        data: {
          skillId: skill.id,
          name: skill.name,
          description: skill.description,
          content: skill.body,
          resources,
        },
      };
    }
    if (action.resourcePath.length > MAX_SKILL_RESOURCE_PATH_CHARS) {
      throw new UserError('技能资料路径过长。', 400);
    }
    const read = await this.#registry.readResource(skill.id, action.resourcePath);
    return {
      event: null,
      data: {
        skillId: skill.id,
        name: skill.name,
        resourcePath: action.resourcePath,
        content: read.content,
        truncated: read.truncated,
        bytes: read.bytes,
      },
    };
  }

  /**
   * Compact enabled catalog for `<runtime_context>` only. The static system prompt stays
   * byte-identical so the prompt cache survives skill changes.
   */
  runtimeContext(sessionId: string): string | null {
    if (this.#isHomeSession(sessionId)) return null;
    const skills = this.#registry.enabledSkills();
    if (!skills.length) return null;
    const lines = [CATALOG_HEADER];
    let used = [...CATALOG_HEADER].length;
    for (const skill of skills) {
      const line = `- ${catalogValue(skill.id, 100)} | ${catalogValue(skill.name, 100)} | `
        + `${catalogValue(skill.description, MAX_CATALOG_DESCRIPTION_CHARS)}`;
      const cost = [...line].length + 1;
      if (used + cost > MAX_SKILL_CATALOG_CHARS) break;
      lines.push(line);
      used += cost;
    }
    return lines.length > 1 ? lines.join('\n') : null;
  }

  formatContextPrompt(): string | null { return null; }

  resolveArtifactPath(): Promise<string | null> { return Promise.resolve(null); }

  captureMilestone(): Promise<null> { return Promise.resolve(null); }

  isOutcomeUncertain(): boolean { return false; }

  cleanupSession(): Promise<void> { return Promise.resolve(); }
}
