import type { SkillId, SkillSummary } from './workspace-contract.ts';

// Pure catalogue is deliberately separated from Pi SDK tool registration.
// Electron main can list skills without pulling worker-only SDK modules.
const skills = [
  { id: 'browser-use', name: '浏览器操作', description: '依据真实网页结果执行和核对操作。',
    content: '先明确网页目标，再用已授予的 browser_exec 获取页面事实、执行最小必要操作并核对结果。相同浏览器 session 保留网页状态；不要假定 Python 变量跨调用存在。截图与工具输出是证据，进程 completed 不等于目标已验证。敏感或不可逆操作先请求明确授权；本地 Python 不是沙箱，不读取凭证或无关宿主文件。' },
  { id: 'research', name: '资料研究', description: '围绕问题核对来源、事实和不确定性。',
    content: '明确要回答的问题与范围，优先一手来源，以已授予的工具收集可核对的证据。区分来源事实、推断和未知；保留来源位置，交叉核对会影响结论的差异。不虚构网页、引用或数据，不把研究扩大为无边界探索。工具不足时如实报告，不以技能说明要求额外权限。' },
  { id: 'review', name: '独立审阅', description: '核对需求、实现与证据中的具体问题。',
    content: '从明确需求和实际材料出发独立核对，不预设实现者结论正确。只报告有依据的问题：位置、触发条件、实际影响与复现方法；区分未验证疑点。没有发现问题也说明检查范围和未覆盖项。审阅只使用已授予工具，不擅自执行修复或取得额外权限。' },
  { id: 'planning', name: '任务规划', description: '澄清目标并制定可验证的最小方案。',
    content: '先沿用已确认目标与约束，缺少关键决定时用 request_user_input 持续澄清。将方案拆为有交付物和验证方法的必要步骤，标明依赖与风险。简单任务直接完成；只在独立职责、上下文隔离或审阅收益明确时按需委派，不固定研究或审阅流水线。关键方案用 submit_plan 等待真实确认，普通回答不替代敏感操作授权。' },
] satisfies Array<SkillSummary & { content: string }>;

export function listAgentSkills(): SkillSummary[] {
  return skills.map(({ id, name, description }) => ({ id, name, description }));
}
export function getAgentSkill(id: SkillId) {
  return skills.find(item => item.id === id) ?? null;
}
