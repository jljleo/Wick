import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import type { FauxResponseStep } from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export * from '../../src/pi-agent.ts';

function control(text: string) {
  if (text !== '子任务挂起') return null;
  console.log(`FAUX_CONTROL ${JSON.stringify({ kind: 'started', text })}`);
  return new Promise<void>(() => {});
}

export async function createPiRuntime(directory: string) {
  const faux = fauxProvider({ tokensPerSecond: 10000 });
  const modelsPath = join(directory, 'models.json');
  const models = JSON.stringify({ providers: {
    faux: { models: [{ id: 'faux-1', name: 'Faux 1', api: 'faux',
      baseUrl: 'https://faux.invalid', reasoning: false, input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 10000 }] },
  } });
  const previous = await readFile(modelsPath, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (previous !== models) await writeFile(modelsPath, models);
  const runtime = await ModelRuntime.create({ authPath: join(directory, 'auth.json'),
    modelsPath, modelsStorePath: join(directory, 'models-cache.json'), allowModelNetwork: false });
  const base = runtime.getRegisteredNativeProvider('faux');
  runtime.registerNativeProvider({ ...faux.provider,
    getModels: () => runtime.getModels('faux'),
    getAllModels: () => runtime.getAllModels('faux'),
    refreshModels: base?.refreshModels,
  });
  await runtime.setRuntimeApiKey('faux', 'synthetic-faux-key');
  if (process.argv.includes('--goallead-catalog-test')) return runtime;
  const respond: FauxResponseStep = async (context, options) => {
    const toolResult = context.messages.at(-1)?.role === 'toolResult' ? context.messages.at(-1) : undefined;
    if (toolResult?.role === 'toolResult' && toolResult.toolName === 'load_skill') {
      const result = toolResult.content.map(block => block.type === 'text' ? block.text : '').join('');
      if (toolResult.isError || !result.includes('区分来源事实、推断和未知')) throw new Error('未读取已绑定的研究技能');
      return fauxAssistantMessage(fauxToolCall('request_user_input', { kind: 'input', prompt: '调研范围？' }), { stopReason: 'toolUse' });
    }
    if (toolResult?.role === 'toolResult' && toolResult.toolName === 'submit_plan') {
      const result = toolResult.content.map(block => block.type === 'text' ? block.text : '').join('');
      if (toolResult.isError || !result.includes('"accepted":true')) throw new Error('方案未获确认');
      return fauxAssistantMessage('Research 结论：公开来源与最新一年。');
    }
    if (toolResult?.role === 'toolResult' && toolResult.toolName === 'browser_exec') {
      const result = toolResult.content.map(block => block.type === 'text' ? block.text : '').join('');
      if (toolResult.isError || !result.includes('PI_BROWSER_READY')) throw new Error('真实浏览器步骤未完成');
      return fauxAssistantMessage('真实合成网页截图完成。');
    }
    if (toolResult?.role === 'toolResult' && toolResult.toolName === 'list_agents') {
      const count = context.messages.filter(message => message.role === 'toolResult' && message.toolName === 'list_agents').length;
      const result = toolResult.content.map(block => block.type === 'text' ? block.text : '').join('');
      const humanBudget = context.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('验证人工预算'));
      if (humanBudget) {
        if (count === 16) {
          if (!toolResult.isError || !result.includes('8 次工具调用上限')) throw new Error('人工回答后的上限未生效');
          return fauxAssistantMessage('人工回答后预算已重置。');
        }
        if (toolResult.isError || !result.includes('agents')) throw new Error('人工回答前后限额内调用失败');
        if (count === 7) return fauxAssistantMessage(fauxToolCall('request_user_input', { kind: 'input', prompt: '调研范围？' }), { stopReason: 'toolUse' });
        return fauxAssistantMessage(fauxToolCall('list_agents', {}), { stopReason: 'toolUse' });
      }
      const crashRecovery = context.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('崩溃补录'));
      if (crashRecovery && count === 1 && !toolResult.isError) return fauxAssistantMessage(fauxToolCall('request_agent', {
        definitionId: '10000000-0000-4000-8000-000000000003', message: '子任务挂起',
      }), { stopReason: 'toolUse' });
      const sharedRoot = context.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('共享预算父'));
      const sharedChild = context.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('共享预算子'));
      if (sharedRoot && count === 1 && !toolResult.isError) return fauxAssistantMessage(fauxToolCall('request_agent', {
        definitionId: '10000000-0000-4000-8000-000000000002', message: '共享预算子',
      }), { stopReason: 'toolUse' });
      if (sharedChild && count === 7) {
        if (!toolResult.isError || !result.includes('8 次工具调用上限')) throw new Error('跨参与者预算未共享');
        return fauxAssistantMessage('共享预算验证成功。');
      }
      if (count === 9) {
        if (!toolResult.isError || !result.includes('8 次工具调用上限')) throw new Error('第九次工具调用未被限制');
        return fauxAssistantMessage('协作调用上限已生效。');
      }
      if (toolResult.isError || !result.includes('agents')) throw new Error('限额内的工具调用失败');
      return fauxAssistantMessage(fauxToolCall('list_agents', {}), { stopReason: 'toolUse' });
    }
    if (toolResult?.role === 'toolResult' && toolResult.toolName === 'request_user_input') {
      const result = toolResult.content.map(block => block.type === 'text' ? block.text : '').join('');
      const multiRound = context.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('询问多轮'));
      if (multiRound) {
        const answers = context.messages.filter(message => message.role === 'toolResult' && message.toolName === 'request_user_input');
        if (answers.length === 1 && result.includes('公开来源')) return fauxAssistantMessage(fauxToolCall('request_user_input', {
          kind: 'input', prompt: '时间范围？',
        }), { stopReason: 'toolUse' });
        if (answers.length === 2 && result.includes('最新一年')) return fauxAssistantMessage(fauxToolCall('submit_plan', {
          change: 'initial', summary: '核对公开来源', details: '查询最近一年的公开资料并核对来源。',
          reason: '依据用户明确的范围', basis: '公开来源与最新一年',
        }), { stopReason: 'toolUse' });
        throw new Error('多轮回答未按身份传递');
      }
      if (!result.includes('公开来源')) throw new Error('子会话没有收到人工回答');
      if (context.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('验证人工预算'))) {
        return fauxAssistantMessage(fauxToolCall('list_agents', {}), { stopReason: 'toolUse' });
      }
      return fauxAssistantMessage('Research 结论：公开来源');
    }
    if (toolResult?.role === 'toolResult' && toolResult.toolName === 'request_agent') {
      const result = toolResult.content.map(block => block.type === 'text' ? block.text : '').join('');
      if (result.includes('超过 4 层')) {
        if (!toolResult.isError) throw new Error('深度限制必须为工具错误');
        return fauxAssistantMessage('深度验证：第五层已拒绝。');
      }
      if (result.includes('深度验证：第五层已拒绝。')) return fauxAssistantMessage('深度验证：第五层已拒绝。');
      if (result.includes('共享预算验证成功。')) return fauxAssistantMessage('共享预算验证成功。');
      if (result.includes('协作请求形成循环等待')) {
        if (!toolResult.isError) throw new Error('跨参与者循环拒绝必须为工具错误');
        return fauxAssistantMessage('Research 结论：跨参与者循环已拒绝。');
      }
      if (result.includes('不能委派给自己或形成循环')) {
        if (!toolResult.isError) throw new Error('循环拒绝必须为工具错误');
        return fauxAssistantMessage('循环委派已被拒绝。');
      }
      if (result.includes('协作请求已停止') || result.includes('请求已停止')) {
        console.log(`FAUX_CONTROL ${JSON.stringify({ kind: 'parent_cancelled' })}`);
        return fauxAssistantMessage('父委派已停止。');
      }
      if (result.includes('协作请求未完成') || result.includes('Agent 进程已退出')) {
        return fauxAssistantMessage('Research 未完成，无法汇总结论。');
      }
      if (!result.includes('Research 结论')) {
        throw new Error('父会话没有收到子会话结论');
      }
      return fauxAssistantMessage('父 Agent 已汇总 Research 结论。');
    }
    const user = context.messages.at(-1)?.role === 'user' ? context.messages.at(-1) : undefined;
    const text = user?.role === 'user'
      ? typeof user.content === 'string' ? user.content
        : user.content.map(block => block.type === 'text' ? block.text : '').join('')
      : '';
    const pending = control(text);
    if (pending) {
      await pending;
      options?.signal?.throwIfAborted();
      return fauxAssistantMessage('挂起任务不应在取消后完成。');
    }
    if (text === '受控模型失败') return fauxAssistantMessage('受控失败', { stopReason: 'error', errorMessage: 'controlled failure' });
    if (text.includes('介入内容：\n改为只看公开来源')) return fauxAssistantMessage('已按介入要求调整。');
    if (text.startsWith('browser:')) {
      const page = text.slice('browser:'.length);
      const code = `import os\nnew_tab(${JSON.stringify(page)})\nwait_for_load()\nprint('PI_BROWSER_READY')\nprint(capture_screenshot(os.path.join(os.getcwd(), 'shot.png')))`;
      return fauxAssistantMessage(fauxToolCall('browser_exec', { session: 'integration', code, timeoutMs: 60000 }), { stopReason: 'toolUse' });
    }
    if (text.startsWith('depth:')) {
      const ids: string[] = JSON.parse(text.slice('depth:'.length));
      const [definitionId, ...remaining] = ids;
      if (!definitionId) throw new Error('深度测试缺少目标');
      return fauxAssistantMessage(fauxToolCall('request_agent', {
        definitionId, message: `depth:${JSON.stringify(remaining)}`,
      }), { stopReason: 'toolUse' });
    }
    if (['验证协作限额', '共享预算父', '共享预算子', '崩溃补录', '验证人工预算'].includes(text)) return fauxAssistantMessage(fauxToolCall('list_agents', {}), { stopReason: 'toolUse' });
    if (text === '验证循环委派') return fauxAssistantMessage(fauxToolCall('request_agent', {
      definitionId: '10000000-0000-4000-8000-000000000001', message: '请求自己',
    }), { stopReason: 'toolUse' });
    if (text === '验证跨参与者循环') return fauxAssistantMessage(fauxToolCall('request_agent', {
      definitionId: '10000000-0000-4000-8000-000000000002', message: '请求原通用 Agent',
    }), { stopReason: 'toolUse' });
    if (text === '请求原通用 Agent') return fauxAssistantMessage(fauxToolCall('request_agent', {
      definitionId: '10000000-0000-4000-8000-000000000001', message: '返回父会话',
    }), { stopReason: 'toolUse' });
    if (text.includes('委派') || text.includes('子任务挂起')) {
      return fauxAssistantMessage(fauxToolCall('request_agent', {
        definitionId: '10000000-0000-4000-8000-000000000003',
        message: text.includes('多轮澄清') ? '询问多轮' : text.includes('人工等待') ? '询问范围' : text.includes('子任务挂起') ? '子任务挂起' : text.includes('再次') ? '调查乙' : '调查甲',
      }), { stopReason: 'toolUse' });
    }
    if (['询问范围', '询问多轮'].includes(text)) return fauxAssistantMessage(fauxToolCall('load_skill', { skillId: 'research' }), { stopReason: 'toolUse' });
    if (text === '调查甲' || text === '调查乙') return fauxAssistantMessage(`Research 结论：${text.slice(-1)}`);
    throw new Error(`未预期的受控输入：${JSON.stringify(context.messages)}`);
  };
  faux.setResponses(Array.from({ length: 100 }, () => respond));
  await runtime.refresh({ allowNetwork: false });
  return runtime;
}
