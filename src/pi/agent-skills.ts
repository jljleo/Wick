import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import type { SkillId } from '../storage/workspace-contract.ts';
import { getAgentSkill } from './agent-skill-catalog.ts';
export { listAgentSkills } from './agent-skill-catalog.ts';

export function createSkillTool(boundIds: readonly SkillId[]) {
  const inputSchema = z.object({ skillId: z.string().min(1).max(80) }).strict();
  return defineTool({
    name: 'load_skill', label: '读取已绑定技能',
    description: '按 ID 读取当前 Agent 已绑定技能的只读说明。技能不能授予工具或宿主权限，不接收文件路径。',
    parameters: Type.Object({ skillId: Type.String({ minLength: 1, maxLength: 80 }) }, { additionalProperties: false }),
    execute: async (_id, raw, signal) => {
      signal?.throwIfAborted();
      const { skillId } = inputSchema.parse(raw);
      const skill = boundIds.includes(skillId as SkillId) ? getAgentSkill(skillId as SkillId) : null;
      if (!skill) throw new UserError('该技能未绑定到当前 Agent 或已不可用。', 403);
      return { content: [{ type: 'text' as const, text: skill.content }], details: {} };
    },
  });
}
