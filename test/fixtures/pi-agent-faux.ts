import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import type { FauxResponseStep } from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export * from '../../src/pi-agent.ts';

function suspended(text: string) {
  if (text !== '受控浏览器挂起') return null;
  console.log(`FAUX_CONTROL ${JSON.stringify({ kind: 'started', text })}`);
  return new Promise<void>(() => {});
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
      if (toolResult.isError) throw new Error(`${toolResult.toolName} 返回错误：${result}`);
      if (toolResult.toolName === 'browser_exec') {
        if (!result.includes('PI_BROWSER_READY')) throw new Error('真实浏览器步骤未完成');
        return fauxAssistantMessage('真实合成网页步骤完成。');
      }
      if (toolResult.toolName === 'request_user_input') {
        if (!result.includes('"confirmed":true')) throw new Error('人工确认未返回真值');
        return fauxAssistantMessage('已收到浏览器操作确认。');
      }
      if (toolResult.toolName === 'load_skill') return fauxAssistantMessage('已读取浏览器技能。');
      throw new Error(`未预期的工具结果：${toolResult.toolName}`);
    }

    const user = context.messages.at(-1)?.role === 'user' ? context.messages.at(-1) : undefined;
    const text = user?.role === 'user'
      ? typeof user.content === 'string'
        ? user.content
        : user.content.map(block => block.type === 'text' ? block.text : '').join('')
      : '';
    const pending = suspended(text);
    if (pending) {
      await pending;
      options?.signal?.throwIfAborted();
      return fauxAssistantMessage('挂起任务不应在取消后完成。');
    }
    if (text.includes('介入内容：\n改为只看公开来源')) return fauxAssistantMessage('已按介入要求调整。');
    if (text.startsWith('browser:')) {
      const page = text.slice('browser:'.length);
      const code = [
        'import os',
        `new_tab(${JSON.stringify(page)})`,
        'wait_for_load()',
        "print('PI_BROWSER_READY')",
        "print(capture_screenshot(os.path.join(os.getcwd(), 'shot.png')))",
      ].join('\n');
      return fauxAssistantMessage(fauxToolCall('browser_exec', {
        session: 'integration',
        code,
        timeoutMs: 60_000,
      }), { stopReason: 'toolUse' });
    }
    if (text === '请求浏览器确认') {
      return fauxAssistantMessage(fauxToolCall('request_user_input', {
        kind: 'confirmation',
        prompt: '是否允许执行这次合成浏览器操作？',
      }), { stopReason: 'toolUse' });
    }
    throw new Error(`未预期的受控输入：${JSON.stringify(context.messages)}`);
  };

  faux.setResponses(Array.from({ length: 100 }, () => respond));
  await runtime.refresh({ allowNetwork: false });
  return runtime;
}
