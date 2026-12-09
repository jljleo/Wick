import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import type { FauxResponseStep } from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export * from '../../src/pi/pi-agent.ts';

function suspended(text: string) {
  if (text !== '受控浏览器挂起') return null;
  console.log(`FAUX_CONTROL ${JSON.stringify({ kind: 'started', text })}`);
  return new Promise<void>(() => {});
}

function messageText(message: { content: string | Array<{ type: string; text?: string }> } | undefined) {
  if (!message) return '';
  return typeof message.content === 'string'
    ? message.content
    : message.content.map(block => block.type === 'text' ? block.text ?? '' : '').join('');
}

export async function createPiRuntime(directory: string) {
  const faux = fauxProvider({ tokensPerSecond: 10_000 });
  const modelsPath = join(directory, 'models.json');
  const models = JSON.stringify({
    providers: {
      faux: {
        models: [{
          id: 'faux-1',
          name: 'Faux 1',
          api: 'faux',
          baseUrl: 'https://faux.invalid',
          reasoning: false,
          input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 100_000,
          maxTokens: 10_000,
        }],
      },
    },
  });
  const previous = await readFile(modelsPath, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (previous !== models) await writeFile(modelsPath, models);

  const runtime = await ModelRuntime.create({
    authPath: join(directory, 'auth.json'),
    modelsPath,
    modelsStorePath: join(directory, 'models-cache.json'),
    allowModelNetwork: false,
  });
  const base = runtime.getRegisteredNativeProvider('faux');
  runtime.registerNativeProvider({
    ...faux.provider,
    getModels: () => runtime.getModels('faux'),
    getAllModels: () => runtime.getAllModels('faux'),
    refreshModels: base?.refreshModels,
  });
  await runtime.setRuntimeApiKey('faux', 'synthetic-faux-key');
  if (process.argv.includes('--goallead-catalog-test')) return runtime;

  const respond: FauxResponseStep = async (context, options) => {
    const toolResult = context.messages.at(-1)?.role === 'toolResult' ? context.messages.at(-1) : undefined;
    if (toolResult?.role === 'toolResult') {
      const result = toolResult.content.map(block => block.type === 'text' ? block.text : '').join('');
      if (toolResult.toolName === 'observe') {
        const parsed = JSON.parse(result) as { ok: boolean; data?: { screenshot?: string }; error?: { code?: string } };
        if (!parsed.ok) {
          if (toolResult.isError !== true) throw new Error(`observe 失败结果未标记 isError: true：${result}`);
          return fauxAssistantMessage(`观察失败：${parsed.error?.code ?? 'UNKNOWN'}`);
        }
        if (toolResult.isError) throw new Error(`${toolResult.toolName} 返回错误：${result}`);
        if (!parsed.data?.screenshot) throw new Error(`真实浏览器未返回截图：${result}`);
        return fauxAssistantMessage('真实合成网页步骤完成。');
      }
      if (toolResult.isError) throw new Error(`${toolResult.toolName} 返回错误：${result}`);
      if (toolResult.toolName === 'list_tabs') {
        const parsed = JSON.parse(result) as { ok: boolean; data?: { tree?: { browsers?: Array<{ browserId: string }> } } };
        for (const field of ['pendingPairings', 'requestId', 'verificationCode', 'createdAt', 'expiresAt']) {
          if (result.includes(`"${field}":`)) throw new Error(`list_tabs 向模型泄露审批字段：${field}`);
        }
        await writeFile(join(directory, 'list-tabs-model-result.json'), result, { mode: 0o600 });
        const browserId = parsed.data?.tree?.browsers?.[0]?.browserId;
        if (!parsed.ok || !browserId) throw new Error(`未找到已连接的浏览器：${result}`);
        const lastUser = context.messages.findLast(message => message.role === 'user');
        const userText = lastUser?.role === 'user' ? messageText(lastUser) : '';
        if (!userText.startsWith('browser:')) throw new Error(`缺少目标网址：${userText}`);
        return fauxAssistantMessage(fauxToolCall('open_tab', {
          browserId,
          url: userText.slice('browser:'.length),
        }), { stopReason: 'toolUse' });
      }
      if (toolResult.toolName === 'open_tab') {
        const parsed = JSON.parse(result) as { ok: boolean; data?: { tabId?: number } };
        const openCall = context.messages.findLast(message => message.role === 'assistant')?.content
          .find(block => block.type === 'toolCall' && block.name === 'open_tab');
        const browserId = openCall?.type === 'toolCall' ? String(openCall.arguments.browserId ?? '') : '';
        if (!parsed.ok || !parsed.data?.tabId || !browserId) throw new Error(`打开标签失败：${result}`);
        return fauxAssistantMessage(fauxToolCall('observe', {
          browserId,
          tabId: parsed.data.tabId,
          screenshot: true,
        }), { stopReason: 'toolUse' });
      }
      if (toolResult.toolName === 'request_user_input') {
        if (!result.includes('"confirmed":true')) throw new Error('人工确认未返回真值');
        return fauxAssistantMessage('已收到浏览器操作确认。');
      }
      if (toolResult.toolName === 'load_skill') return fauxAssistantMessage('已读取浏览器技能。');
      throw new Error(`未预期的工具结果：${toolResult.toolName}`);
    }

    const user = context.messages.at(-1)?.role === 'user' ? context.messages.at(-1) : undefined;
    const text = user?.role === 'user' ? messageText(user) : '';
    const pending = suspended(text);
    if (pending) {
      await pending;
      options?.signal?.throwIfAborted();
      return fauxAssistantMessage('挂起任务不应在取消后完成。');
    }
    if (text.includes('介入内容：\n改为只看公开来源')) return fauxAssistantMessage('已按介入要求调整。');
    if (text.startsWith('browser:')) {
      return fauxAssistantMessage(fauxToolCall('list_tabs', {}), { stopReason: 'toolUse' });
    }
    if (text === '请求浏览器确认') {
      return fauxAssistantMessage(fauxToolCall('request_user_input', {
        kind: 'confirmation',
        prompt: '是否允许执行这次合成浏览器操作？',
      }), { stopReason: 'toolUse' });
    }
    if (text === '长摘要布局回归') {
      return fauxAssistantMessage(
        '截图已保存：google_now.png\n\n显示的是 Google 香港站首页 (google.com.hk)，页面标题为 "Google"，包含搜索框和 I\'m Feeling Lucky 按钮，加载正常，并补充一段足够长的验证摘要用于确保状态胶囊与底部命令栏在各种窗口宽度下均不发生横向撑爆或右侧裁切。',
      );
    }
    throw new Error(`未预期的受控输入：${JSON.stringify(context.messages)}`);
  };

  faux.setResponses(Array.from({ length: 100 }, () => respond));
  await runtime.refresh({ allowNetwork: false });
  return runtime;
}
