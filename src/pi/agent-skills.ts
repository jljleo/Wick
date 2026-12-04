import { Type } from 'typebox';
import { z } from 'zod';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { UserError } from '../storage/domain.ts';
import type { SkillId, SkillSummary } from '../storage/workspace-contract.ts';

// Single SkillRegistry: static catalogue plus the load_skill tool. Only the tool type is
// imported from the Pi SDK (erased at build), so Electron main can list skills without
// loading any Pi SDK runtime module.
export const SKILL_CATALOG = [
  { id: 'browser-use', name: '浏览器操作', description: '依据真实网页结果执行和核对操作。',
    content: '先明确当前目标是否需要操作网页（纯文本问答或整理既有结论可直接回答，无需调用浏览器工具）。需要操作网页时通过固定原子浏览器工具获取页面事实并核对结果：1) 用 list_tabs 查看已连接的浏览器与标签页，必要时用 open_tab 或 focus_tab（仅限无凭据的 http/https 网址）切换目标标签；2) 每轮新对话、页面跳转、切页或收到 click 返回的 openedTab 后，操作前必须先对最新 tabId 调用 observe 获取页面标题、URL 与元素 ref，切勿复用旧轮 ref，需留存图像证据时传 screenshot: true；3) 仅凭最新 ref 调用 click、fill、press、scroll 或 wait_for，遇到 STALE_REF 时必须重新 observe；4) 遇到验证码、滑块安全验证或登录拦截时严禁尝试绕过或反复重试，立即调用 request_user_input 请用户在浏览器手动完成后再继续；敏感或不可逆操作前同样先请求明确授权，绝不关闭用户浏览器或标签页。' },
  { id: 'research', name: '资料研究', description: '围绕问题核对来源、事实和不确定性。',
    content: '明确要回答的问题与范围，优先一手来源，以已授予的工具收集可核对的证据。区分来源事实、推断和未知；保留来源位置，交叉核对会影响结论的差异。不虚构网页、引用或数据，不把研究扩大为无边界探索。工具不足时如实报告，不以技能说明要求额外权限。' },
  { id: 'review', name: '独立审阅', description: '核对需求、实现与证据中的具体问题。',
    content: '从明确需求和实际材料出发独立核对，不预设实现者结论正确。只报告有依据的问题：位置、触发条件、实际影响与复现方法；区分未验证疑点。没有发现问题也说明检查范围和未覆盖项。审阅只使用已授予工具，不擅自执行修复或取得额外权限。' },
  { id: 'planning', name: '任务规划', description: '澄清目标并制定可验证的最小方案。',
    content: '先沿用已确认目标与约束，缺少关键决定时用 request_user_input 持续澄清。将方案拆为有交付物和验证方法的必要步骤，标明依赖与风险。简单网页任务直接完成；当前 Browser Agent 不创建、请求或委派其他 Agent。关键方案用 submit_plan 等待真实确认，普通回答不替代敏感操作授权。' },
] satisfies ReadonlyArray<SkillSummary & { content: string }>;

export function listAgentSkills(): SkillSummary[] {
  return SKILL_CATALOG.map(({ id, name, description }) => ({ id, name, description }));
}

export function getAgentSkill(id: SkillId) {
  return SKILL_CATALOG.find(item => item.id === id) ?? null;
}

const skillParameters = Type.Object({ skillId: Type.String({ minLength: 1, maxLength: 80 }) }, { additionalProperties: false });

export function createSkillTool(boundIds: readonly SkillId[]): ToolDefinition {
  const inputSchema = z.object({ skillId: z.string().min(1).max(80) }).strict();
  return {
    name: 'load_skill', label: '读取已绑定技能',
    description: '按 ID 读取当前 Agent 已绑定技能的只读说明。技能不能授予工具或宿主权限，不接收文件路径。',
    parameters: skillParameters,
    execute: async (_id, raw, signal) => {
      signal?.throwIfAborted();
      const { skillId } = inputSchema.parse(raw);
      const skill = boundIds.includes(skillId as SkillId) ? getAgentSkill(skillId as SkillId) : null;
      if (!skill) throw new UserError('该技能未绑定到当前 Agent 或已不可用。', 403);
      return { content: [{ type: 'text' as const, text: skill.content }], details: {} };
    },
  };
}
