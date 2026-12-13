import { Type } from 'typebox';
import { z } from 'zod';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { peerResultSchema } from '../core/agent-contract.ts';
import type { PeerAction, PeerResult } from '../core/agent-contract.ts';
import { UserError } from '../storage/domain.ts';
import type { SkillId, SkillSummary } from '../storage/workspace-contract.ts';
import { SKILL_CAPABILITY_ID } from '../local/skill-contract.ts';

// Built-in read-only baseline shared by the SkillRegistry and the host snapshot. Only the tool
// type is imported from the Pi SDK (erased at build), so Electron main can list skills without
// loading any Pi SDK runtime module.
export const BUILTIN_SKILL_CATALOG = [
  { id: 'browser-use', name: '浏览器操作', description: '依据真实网页结果执行和核对操作。',
    content: '先确认是否需要网页交互：纯文本问答或整理已有信息可直接回答；需要操作网页时依据工具说明按页面事实推进，先通过 observe 获取带 ref 的页面快照再执行后续动作，并按真实工具结果如实汇报、在受阻或敏感步骤请求人工协助。' },
  { id: 'research', name: '资料研究', description: '围绕问题核对来源、事实和不确定性。',
    content: '明确要回答的问题与范围，优先一手来源，以已授予的工具收集可核对的证据。区分来源事实、推断和未知；保留来源位置，交叉核对会影响结论的差异。不虚构网页、引用或数据，不把研究扩大为无边界探索。工具不足时如实报告，不以技能说明要求额外权限。' },
  { id: 'review', name: '独立审阅', description: '核对需求、实现与证据中的具体问题。',
    content: '从明确需求和实际材料出发独立核对，不预设实现者结论正确。只报告有依据的问题：位置、触发条件、实际影响与复现方法；区分未验证疑点。没有发现问题也说明检查范围和未覆盖项。审阅只使用已授予工具，不擅自执行修复或取得额外权限。' },
  { id: 'planning', name: '任务规划', description: '澄清目标并制定可验证的最小方案。',
    content: '先沿用已确认目标与约束，缺少关键决定时用 request_user_input 持续澄清。将方案拆为有交付物和验证方法的必要步骤，标明依赖与风险。简单网页任务直接完成；当前助手不创建、请求或委派其他 Agent。关键方案用 submit_plan 等待真实确认，普通回答不替代敏感操作授权。' },
] satisfies ReadonlyArray<SkillSummary & { content: string }>;

export function listAgentSkills(): SkillSummary[] {
  return BUILTIN_SKILL_CATALOG.map(({ id, name, description }) => ({ id, name, description }));
}

export function getAgentSkill(id: SkillId) {
  return BUILTIN_SKILL_CATALOG.find(item => item.id === id) ?? null;
}

const skillParameters = Type.Object({
  skillId: Type.String({ minLength: 1, maxLength: 100 }),
  resourcePath: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
}, { additionalProperties: false });

/**
 * Peer-capability proxy: every read happens in the main-process SkillRegistry, so the worker never
 * gains file access and a Skill can never add tools, grants or approval exemptions.
 */
export function createSkillTool(
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
): ToolDefinition {
  const inputSchema = z.object({
    skillId: z.string().trim().min(1).max(100),
    resourcePath: z.string().trim().min(1).max(500).optional(),
  }).strict();
  return {
    name: 'load_skill', label: '按需读取技能',
    description: '按 ID 读取已启用技能的只读说明；可选 resourcePath 读取同目录只读资料。技能只提供指导，不授予工具、目录写权限或审批豁免。',
    parameters: skillParameters,
    execute: async (_id, raw, signal) => {
      signal?.throwIfAborted();
      const action = inputSchema.parse(raw);
      const result = peerResultSchema.parse(await invoke({
        kind: 'capability',
        capability: SKILL_CAPABILITY_ID,
        action,
      }, signal));
      if (result.kind !== 'capability') throw new UserError('技能读取返回类型无效。');
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result) }],
        details: {},
        ...(!result.ok ? { isError: true } : {}),
      };
    },
  };
}
