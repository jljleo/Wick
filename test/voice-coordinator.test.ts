import assert from 'node:assert/strict';
import test from 'node:test';
import { VoiceCoordinator } from '../src/electron/voice-coordinator.ts';

test('语音自动发送前无可用模型时保留草稿并给出明确提示', async () => {
  const drafts: Array<{ reason: string; error?: string; text: string }> = [];
  const coordinator = new VoiceCoordinator({
    voice: () => ({ isCapturing: () => false, startCapture: async () => {}, getState: () => ({}) }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async () => { throw new Error('不应自动发送'); },
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: { getHome: () => null, getTask: () => null, sendTaskMessage: () => ({ runId: 'unused' }) } as never,
    wake: () => {},
    draft: draft => { drafts.push(draft); },
    submitted: () => {},
    canAutoSend: () => false,
  });
  await coordinator.handleTranscript({ autoSend: true, text: '你好 Wick', target: { kind: 'home' } } as never);
  assert.equal(drafts[0]?.reason, 'send_failed');
  assert.match(drafts[0]?.error ?? '', /尚未配置可用模型/);
  assert.equal(drafts[0]?.text, '你好 Wick');
  coordinator.dispose();
});

test('语音自动发送在等待模型回复期间进入回复准备态', async () => {
  const phases: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      getState: () => ({}),
      beginReply: () => { phases.push('replying'); },
      endReply: () => { phases.push('idle'); },
      speakReply: async () => {},
    }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async () => {
        assert.deepEqual(phases, ['replying']);
        await pending;
        return {
          receipts: [], reply: '你好', runId: 'reply-run',
          detail: { home: { id: 'home' }, messages: [], events: [], runs: [], taskRefs: [], messageCursor: 0 },
          dispatchedTaskIds: [], continuedTaskId: null,
        } as never;
      },
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: { getHome: () => null, getTask: () => null, sendTaskMessage: () => ({ runId: 'unused' }) } as never,
    wake: () => {},
    draft: () => {},
    submitted: () => {},
  });
  const turn = coordinator.handleTranscript({ autoSend: true, text: '你好', target: { kind: 'home' } } as never);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(phases, ['replying']);
  release();
  await turn;
  coordinator.dispose();
});

test('S07-11：Home 派活播简短回执，直答播原句，任务语音按 run 隔离', async () => {
  const spoken: string[] = [];
  const submitted: string[] = [];
  const pair = ['a', 'b'].map(taskId => ({ taskId, kind: 'spawned', outcome: 'accepted' }));
  let homeResult = {
    receipts: pair, reply: '直接回答', runId: 'home-run',
    detail: { home: { id: 'home' }, messages: [{ text: '另一轮回复' }], events: [], runs: [{ id: 'home-run' }], taskRefs: [], messageCursor: 0 },
    dispatchedTaskIds: ['a', 'b'], continuedTaskId: null as string | null,
  };
  const voice = {
    isCapturing: () => false,
    startCapture: async () => {},
    getState: () => ({ phase: 'replying' }),
    speakReply: async (text: string) => { spoken.push(text); },
  };
  const coordinator = new VoiceCoordinator({
    voice: () => voice as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async () => homeResult as never,
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: {
      getHome: () => homeResult.detail,
      getTask: (id: string) => ({ task: { id, title: '报告' } }),
      sendTaskMessage: () => ({ runId: 'task-run' }),
    } as never,
    wake: () => {},
    draft: () => {},
    submitted: event => { submitted.push(`${event.scope}:${event.runId}`); },
  });
  await coordinator.handleTranscript({ autoSend: true, text: '做两件事', target: { kind: 'home' } } as never);
  assert.deepEqual(spoken, ['2 项已交办']);
  homeResult = { ...homeResult, receipts: [{ taskId: 'task-1', kind: 'continued', outcome: 'accepted' }], dispatchedTaskIds: [], continuedTaskId: 'task-1' };
  await coordinator.handleTranscript({ autoSend: true, text: '继续', target: { kind: 'home' } } as never);
  assert.equal(spoken.at(-1), '已续接到任务：报告');
  homeResult = { ...homeResult, receipts: [...pair, ...homeResult.receipts, { taskId: 'c', kind: 'spawned', outcome: 'unknown' }] };
  await coordinator.handleTranscript({ autoSend: true, text: '混合', target: { kind: 'home' } } as never);
  assert.equal(spoken.at(-1), '2 项已交办，1 项已续接，1 项未确认');
  homeResult = { ...homeResult, receipts: [], continuedTaskId: null };
  await coordinator.handleTranscript({ autoSend: true, text: '直接问', target: { kind: 'home' } } as never);
  assert.equal(spoken.at(-1), '直接回答');

  await coordinator.handleTranscript({ autoSend: true, text: '继续任务', target: { kind: 'task', taskId: 'task-1' } } as never);
  coordinator.handleCompletedTurn({ scope: 'home', taskId: 'home', runId: 'home-run', text: '不应播报' });
  coordinator.handleCompletedTurn({ scope: 'task', taskId: 'task-1', runId: 'task-run', text: '任务完成' });
  assert.equal(spoken.at(-1), '任务完成');
  assert.deepEqual(submitted, []);
  coordinator.dispose();
  coordinator.handleCompletedTurn({ scope: 'task', taskId: 'task-1', runId: 'task-run', text: '不应播报' });
  assert.equal(spoken.at(-1), '任务完成');
});

test('语音回复按最新交互归属，外部投递以宿主回执为准，迟到结果不能插播或关闭新回复', async () => {
  const spoken: string[] = [];
  const pending = Promise.withResolvers<void>();
  const coordinator = new VoiceCoordinator({
    voice: () => ({ getState: () => ({ phase: 'replying' }), speakReply: async (text: string) => spoken.push(text),
      beginReply() {}, endReply() { spoken.push('结束'); } }) as never,
    home: { sendHomeMessage: async ({ text }: { text: string }) => {
      if (text === '第一轮') await pending.promise;
      return { receipts: [], externalReceipts: ['Codex 交办回执 · 投递未确认，请勿重发 · 3d134ea1-2bbe-4ff3-b195-4674e344e6dc'],
        reply: '已全部完成', runId: text, detail: { home: { id: 'home' } } };
    } } as never,
    lead: { sendTaskMessage: () => ({ runId: 'task-run' }) } as never,
    wake() {}, draft() {}, submitted() {},
  });
  const ask = (text: string) => coordinator.handleTranscript({ text, autoSend: true, target: { kind: 'home' } });
  const old = ask('第一轮');
  await coordinator.handleTranscript({ text: '任务', autoSend: true, target: { kind: 'task', taskId: 'task' } });
  pending.resolve();
  await old;
  assert.deepEqual(spoken, []);
  await ask('新一轮');
  coordinator.handleCompletedTurn({ scope: 'task', taskId: 'task', runId: 'task-run', text: '旧任务' });
  coordinator.forgetRun('task-run');
  assert.deepEqual(spoken, ['Codex，投递未确认，请勿重发']);
  coordinator.dispose();
});

test('取消回复准备态后迟到的完成事件不得重新开始播报', async () => {
  let phase: 'replying' | 'idle' = 'replying';
  let spoken = 0;
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      getState: () => ({ phase }),
      speakReply: async () => { spoken += 1; },
    }) as never,
    home: {} as never,
    lead: {
      getHome: () => null,
      getTask: () => ({ task: { id: 'task-1', title: '任务' } }),
      sendTaskMessage: () => ({ runId: 'late-run' }),
    } as never,
    wake: () => {},
    draft: () => {},
    submitted: () => {},
  });

  await coordinator.handleTranscript({ autoSend: true, text: '你好', target: { kind: 'task', taskId: 'task-1' } } as never);
  phase = 'idle';
  coordinator.handleCompletedTurn({ scope: 'task', taskId: 'task-1', runId: 'late-run', text: '迟到回复' });
  assert.equal(spoken, 0);
  coordinator.dispose();
});

test('S05-5：语音复核草稿按来源窗口回填，主窗不再打开灵动岛', async () => {
  const origins: { window: string; scope: string }[] = [];
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      getState: () => ({}),
      speakReply: async () => {},
    }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async () => { throw new Error('unused'); },
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: { getHome: () => null, getTask: () => null, sendTaskMessage: () => ({ runId: 'run' }) } as never,
    wake: () => {},
    draft: (_draft, origin) => { origins.push(origin); },
    submitted: () => {},
  });
  await coordinator.startCapture({ target: 'home', source: 'workbench' });
  await coordinator.handleTranscript({ autoSend: false, text: '主窗草稿', target: { kind: 'home' } } as never);
  await coordinator.startCapture({ target: 'home', source: 'companion' });
  await coordinator.handleTranscript({ autoSend: false, text: '岛草稿', target: { kind: 'home' } } as never);
  assert.deepEqual(origins, [
    { window: 'main', scope: 'permanent' },
    { window: 'companion', scope: 'companion' },
  ]);
});


test('Wave4-05：热键唤起只记目标，停麦提交时装配自动看屏并强制走任务上下文', async () => {
  const events: string[] = [];
  const sent: Array<Record<string, unknown>> = [];
  const homeInputs: Array<Record<string, unknown>> = [];
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      getState: () => ({}),
      speakReply: async () => {},
    }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async input => {
        homeInputs.push(input as never);
        return {
          detail: { home: { id: 'home' }, messages: [], events: [], runs: [{ id: 'run' }], taskRefs: [], messageCursor: 0 },
          receipts: [], reply: '', runId: 'run', dispatchedTaskIds: [], continuedTaskId: null,
        } as never;
      },
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: {
      getHome: () => null,
      getTask: (id: string) => ({ task: { id, title: '报告' } }),
      sendTaskMessage: (input: never) => { sent.push(input); return { runId: 'task-run' }; },
    } as never,
    wake: () => {},
    draft: () => {},
    submitted: () => {},
    autoContext: {
      noteSummonTarget: async () => { events.push('note'); },
      clearSummonTarget: () => { events.push('clear'); },
      apply: async input => {
        events.push(`apply:${input.surface}`);
        return {
          stagedImageIds: ['auto-frame'],
          runtimeContextBlock: '<untrusted_desktop_context>\n应用：Safari\n</untrusted_desktop_context>',
        };
      },
    },
  });
  coordinator.prepareHotkeyCapture();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['clear', 'note'], '唤起只记目标，不抓屏');

  await coordinator.handleTranscript({ autoSend: true, text: '解释这个', target: { kind: 'task', taskId: 'task-1' } } as never);
  assert.equal(sent[0]?.autoRuntimeContext, '<untrusted_desktop_context>\n应用：Safari\n</untrusted_desktop_context>');
  assert.deepEqual(sent[0]?.stagedImageIds, ['auto-frame']);

  coordinator.prepareHotkeyCapture();
  events.length = 0;
  await coordinator.handleTranscript({ autoSend: true, text: '不要看屏，继续上一个问题', target: { kind: 'task', taskId: 'task-1' } } as never);
  assert.equal(sent[1]?.autoRuntimeContext, undefined);
  assert.equal(sent[1]?.stagedImageIds, undefined);
  assert.deepEqual(events, ['clear']);

  await coordinator.handleTranscript({ autoSend: true, text: '你好', target: { kind: 'home' } } as never);
  assert.equal(homeInputs[0]?.surface, 'global_voice');
  coordinator.dispose();
});


test('S05-5：全局快捷键与取消会清空上次待发图片和来源窗口', async () => {
  const sent: Array<{ stagedImageIds?: string[] }> = [];
  const origins: string[] = [];
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      getState: () => ({}),
      speakReply: async () => {},
    }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async input => {
        sent.push(input);
        return {
          detail: { home: { id: 'home' }, messages: [], events: [], runs: [{ id: 'run' }], taskRefs: [], messageCursor: 0 },
          receipts: [], reply: '', runId: 'run', dispatchedTaskIds: [], continuedTaskId: null,
        } as never;
      },
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: { getHome: () => null, getTask: () => null, sendTaskMessage: () => ({ runId: 'run' }) } as never,
    wake: () => {},
    draft: (_draft, origin) => { origins.push(origin.scope); },
    submitted: () => {},
  });
  await coordinator.startCapture({ target: 'home', source: 'workbench', stagedImageIds: ['stale-image'] });
  coordinator.clearPendingContext();
  await coordinator.handleTranscript({ autoSend: true, text: '新录音', target: { kind: 'home' } } as never);
  assert.equal(sent[0]?.stagedImageIds, undefined, '取消后的新录音不得带走旧图');
  coordinator.clearPendingContext();
  await coordinator.handleTranscript({ autoSend: false, text: '复核草稿', target: { kind: 'home' } } as never);
  assert.deepEqual(origins, ['companion'], '取消后草稿回到灵动岛来源');
  coordinator.dispose();
});

test('R3 取消只清空待发上下文，不再重录唤起目标', async () => {
  const events: string[] = [];
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      getState: () => ({}),
      speakReply: async () => {},
    }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async () => { throw new Error('unused'); },
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: { getHome: () => null, getTask: () => null, sendTaskMessage: () => ({ runId: 'run' }) } as never,
    wake: () => {},
    draft: () => {},
    submitted: () => {},
    autoContext: {
      noteSummonTarget: async () => { events.push('note'); },
      clearSummonTarget: () => { events.push('clear'); },
      apply: async () => ({ stagedImageIds: [], runtimeContextBlock: null }),
    },
  });
  coordinator.prepareHotkeyCapture();
  await new Promise(resolve => setImmediate(resolve));
  events.length = 0;
  coordinator.clearPendingContext();
  assert.deepEqual(events, ['clear'], '取消只清状态，不得重录目标');
  coordinator.dispose();
});

test('R3 主工作台发起的语音按 workbench 表面提交', async () => {
  const surfaces: string[] = [];
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      getState: () => ({}),
      speakReply: async () => {},
    }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async () => ({
        detail: { home: { id: 'home' }, messages: [], events: [], runs: [{ id: 'run' }], taskRefs: [], messageCursor: 0 },
        receipts: [], reply: '', runId: 'run', dispatchedTaskIds: [], continuedTaskId: null,
      }) as never,
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: { getHome: () => null, getTask: () => null, sendTaskMessage: () => ({ runId: 'run' }) } as never,
    wake: () => {},
    draft: () => {},
    submitted: () => {},
    autoContext: {
      noteSummonTarget: async () => {},
      clearSummonTarget: () => {},
      apply: async input => {
        surfaces.push(input.surface);
        return { stagedImageIds: [], runtimeContextBlock: null };
      },
    },
  });
  await coordinator.startCapture({ target: 'task', taskId: 'task-1', source: 'workbench' });
  await coordinator.handleTranscript({ autoSend: true, text: '解释这个', target: { kind: 'task', taskId: 'task-1' } } as never);
  assert.deepEqual(surfaces, ['workbench']);
  coordinator.dispose();
});

test('语音浏览器目标由宿主补全元数据，失败草稿保留同一目标', async () => {
  const sent: Array<Record<string, unknown>> = [];
  const drafts: Array<Record<string, unknown>> = [];
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      getState: () => ({}),
      speakReply: async () => {},
    }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async input => {
        sent.push(input as never);
        throw new Error('模拟发送失败');
      },
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: { getHome: () => null, getTask: () => null, sendTaskMessage: () => ({ runId: 'run' }) } as never,
    wake: () => {},
    draft: draft => { drafts.push(draft as never); },
    submitted: () => {},
    resolveBrowserTarget: target => ({
      browserId: target.browserId,
      browserName: 'Chrome',
      tabId: target.tabId,
      title: '示例页',
      url: 'https://example.com/',
    }),
  });
  await coordinator.startCapture({
    target: { kind: 'home' }, source: 'workbench',
    // HostApp may already have resolved the live tab; drafts must still use the lightweight wire shape.
    browserTarget: { browserId: 'chrome-1', tabId: 8, browserName: 'Chrome', title: '示例页', url: 'https://example.com/' } as never,
  });
  await coordinator.handleTranscript({ autoSend: true, text: '读取这个标签页', target: { kind: 'home' } } as never);
  const resolved = typeof sent[0]?.target === 'function' ? (sent[0].target as () => unknown)() : sent[0]?.target;
  assert.deepEqual(resolved, {
    browserId: 'chrome-1', browserName: 'Chrome', tabId: 8, title: '示例页', url: 'https://example.com/',
  });
  assert.deepEqual(drafts[0]?.browserTarget, { browserId: 'chrome-1', tabId: 8 });
  assert.equal(drafts[0]?.reason, 'send_failed');
  coordinator.dispose();
});

test('P1-B：岛内新任务语音直接发送时先建任务再投递，不进入 Home', async () => {
  const created: Array<{ title: string; operationId?: string }> = [];
  const sent: Array<{ taskId: string; text: string }> = [];
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      getState: () => ({}),
      speakReply: async () => {},
    }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async () => { throw new Error('new_task 不得进入 Home'); },
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: {
      getHome: () => null,
      getTask: (id: string) => ({ task: { id, title: '语音新任务' } }),
      createTask: (input: { title: string; operationId?: string }) => {
        created.push(input);
        return { id: 'new-task', title: input.title };
      },
      sendTaskMessage: (input: { taskId: string; text: string }) => {
        sent.push(input);
        return { runId: 'run-new' };
      },
    } as never,
    wake: () => {},
    draft: () => {},
    submitted: () => {},
  });
  await coordinator.startCapture({ target: { kind: 'new_task' }, source: 'companion' });
  await coordinator.handleTranscript({ autoSend: true, text: '整理今天的会议', target: { kind: 'new_task' } } as never);
  assert.equal(created.length, 1, 'autoSend 的新任务语音必须创建任务');
  assert.equal(created[0]?.title, '整理今天的会议');
  assert.ok(created[0]?.operationId, 'createTask 必须带幂等 operationId');
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.taskId, 'new-task');
  assert.equal(sent[0]?.text, '整理今天的会议');
  coordinator.dispose();
});

test('手动附图时语音只追加到原草稿，开启自动发送也不能调用模型或创建任务', async () => {
  const calls: string[] = [];
  const coordinator = new VoiceCoordinator({
    voice: () => ({ isCapturing: () => false, startCapture: async () => {}, getState: () => ({}) }) as never,
    home: { sendHomeMessage: () => { calls.push('sendHome'); } } as never,
    lead: {
      createTask: () => { calls.push('createTask'); return { id: 'new' }; },
      sendTaskMessage: () => { calls.push('sendTask'); return { runId: 'automatic' }; },
    } as never,
    wake() {}, submitted() { calls.push('submitted'); },
    draft: (draft, origin) => { calls.push([origin.window, draft.target.kind, draft.reason, draft.text].join('/')); },
  });
  for (const target of [{ kind: 'home' }, { kind: 'task', taskId: 'abc' }, { kind: 'new_task' }] as const) {
    await coordinator.startCapture({ source: 'companion', target, stagedImageIds: ['manual'] });
    await coordinator.handleTranscript({ target, text: '看图', autoSend: true });
  }
  assert.deepEqual(calls, ['companion/home/review/看图', 'companion/task/review/看图', 'companion/new_task/review/看图']);
  coordinator.dispose();
});

test('P1-B：新任务语音发送失败后重试投递到已创建任务，不重复建任务', async () => {
  const created: Array<{ title: string; operationId?: string }> = [];
  const attempts: Array<{ taskId: string; text: string; requestId: string; stagedImageIds?: string[] }> = [];
  const drafts: Array<{ target: unknown; reason: string; requestId?: string; stagedImageIds?: string[] }> = [];
  let failNext = true;
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      getState: () => ({}),
      speakReply: async () => {},
    }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async () => { throw new Error('unused'); },
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: {
      getHome: () => null,
      getTask: (id: string) => ({ task: { id, title: '语音新任务' } }),
      createTask: (input: { title: string; operationId?: string }) => {
        created.push(input);
        return { id: 'new-task', title: input.title };
      },
      sendTaskMessage: (input: { taskId: string; text: string; requestId: string; stagedImageIds?: string[] }) => {
        attempts.push(input);
        if (failNext) { failNext = false; throw new Error('发送失败，请重试。'); }
        return { runId: 'run-new' };
      },
    } as never,
    wake: () => {},
    draft: draft => { drafts.push(draft as never); },
    submitted: () => {},
    autoContext: { apply: async () => ({ stagedImageIds: ['img-voice'], runtimeContextBlock: null }) },
  });
  await coordinator.startCapture({ target: { kind: 'new_task' }, source: 'companion' });
  await coordinator.handleTranscript({ autoSend: true, text: '整理今天的会议', target: { kind: 'new_task' } } as never);
  assert.equal(created.length, 1);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.reason, 'send_failed');
  assert.deepEqual(drafts[0]?.target, { kind: 'task', taskId: 'new-task' });
  assert.equal(attempts.length, 1);
  // 失败草稿必须带上这次投递的身份，输入框原样重试才能命中同一 requestId。
  assert.equal(drafts[0]?.requestId, attempts[0]?.requestId);
  assert.deepEqual(attempts[0]?.stagedImageIds, ['img-voice']);
  assert.deepEqual(drafts[0]?.stagedImageIds, ['img-voice']);

  await coordinator.handleTranscript({ autoSend: true, text: '整理今天的会议', target: drafts[0]?.target } as never);
  assert.equal(created.length, 1, '重试不得再创建任务');
  assert.equal(attempts.length, 2);
  assert.equal(attempts[1]?.taskId, 'new-task');
  assert.equal(attempts[1]?.text, '整理今天的会议');
  coordinator.dispose();
});

test('Codex 语音回答只回到指定问题，开启自动发送也不投递聊天，且不唤醒灵动岛', async () => {
  const drafts: unknown[] = [];
  let woke = 0;
  const coordinator = new VoiceCoordinator({
    voice: () => ({ isCapturing: () => false, startCapture: async () => {}, getState: () => ({}) }) as never,
    home: {} as never, lead: {} as never, wake: () => { woke += 1; },
    draft: draft => drafts.push(draft), submitted: () => assert.fail('不得自动发送'),
  });
  const target = { kind:'codex_answer' as const, interventionKey:crypto.randomUUID(), index:1 };
  await coordinator.startCapture({ target, source:'workbench' }, { senderIsMain:true });
  assert.equal(woke, 0, '工作台/Codex 语音回答不得误唤醒灵动岛');
  await coordinator.handleTranscript({target,text:'在输入框下方',autoSend:true});
  assert.partialDeepStrictEqual(drafts,[{target,text:'在输入框下方',reason:'review'}]);
});

test('replying 阶段遇到任务失败/取消或空回复时必须调用 endReply，防止灵动岛卡死与全局 Esc 长期被劫持', async () => {
  let phase = 'idle';
  let endCalls = 0;
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      isCapturing: () => false,
      startCapture: async () => {},
      beginReply: () => { phase = 'replying'; },
      endReply: () => { phase = 'idle'; endCalls += 1; },
      getState: () => ({ phase }),
      speakReply: async () => {},
    }) as never,
    home: {
      ensureMigrated: () => { throw new Error('unused'); },
      getHomeDetail: () => { throw new Error('unused'); },
      sendHomeMessage: async () => { throw new Error('unused'); },
      reassignContinuedTask: async () => { throw new Error('unused'); },
    },
    lead: {
      getHome: () => null,
      getTask: () => null,
      sendTaskMessage: () => ({ runId: 'run-fail' }),
    } as never,
    wake: () => {},
    draft: () => {},
    submitted: () => {},
  });
  await coordinator.startCapture({ target: { kind: 'task', taskId: 'task-1' }, source: 'companion' });
  await coordinator.handleTranscript({ autoSend: true, text: '执行任务', target: { kind: 'task', taskId: 'task-1' } } as never);
  assert.equal(phase, 'replying');
  coordinator.forgetRun('run-fail');
  assert.equal(phase, 'idle', '任务失败/取消清理 run 时必须退出 replying');
  assert.equal(endCalls, 1);

  // 空文本回复也必须退出 replying。
  phase = 'replying';
  coordinator.handleCompletedTurn({ scope: 'home', taskId: 'home', runId: 'run-empty', text: '' });
  assert.equal(phase, 'idle', '空文本回复不得滞留在 replying');
  assert.equal(endCalls, 2);
  coordinator.dispose();
});

test('M3 只有明确向主会话发出的模式口令在本机生效，静音仍展示本轮结果', async () => {
  const events: string[] = [];
  let mode = 'normal';
  const coordinator = new VoiceCoordinator({
    voice: () => ({
      getState: () => ({ phase: 'replying' }),
      beginReply: () => {}, endReply: () => { events.push('end'); },
      speakReply: async (text: string) => { events.push('speak ' + text); },
    }) as never,
    responses: {
      muted: () => mode === 'silent',
      change: async value => { mode = value; events.push('mode ' + value); },
      preview: text => { events.push('preview ' + text); },
    },
    home: { sendHomeMessage: async () => {
      events.push('send');
      return { receipts: [], reply: '结果', runId: 'run', detail: { home: { id: 'home' } } };
    } } as never,
    lead: {} as never, wake: () => {}, submitted: () => {},
    draft: draft => { events.push('draft ' + draft.text); },
  });
  const say = (text: string, autoSend = true) => coordinator.handleTranscript({ autoSend, text, target: { kind: 'home' } } as never);
  await say('切换到静音模式。');
  await say('写一下静音模式的说明');
  await say('退出静音模式', false);
  await say('切换到专注模式');
  await say('有什么进展');
  assert.deepEqual(events, [
    'mode silent', 'preview 已切换到静音模式', 'send', 'preview 结果', 'end', 'draft 退出静音模式',
    'mode focus', 'preview 已切换到专注模式', 'send', 'preview 结果', 'speak 结果',
  ]);
  coordinator.dispose();
});

test('资料口令只取本轮全局对话键。取消、附件、工作台、手动发送与跨任务输入不复用目标', async () => {
  const events: string[] = [];
  const coordinator = new VoiceCoordinator({
    voice: () => ({ getState: () => ({}), isCapturing: () => false, startCapture: async () => {} }) as never,
    responses: {
      muted: () => false, change: async () => {}, preview: text => events.push(text),
      prepareMaterials: () => text => text === '这部分再短一点' ? Promise.resolve('仅修改选中内容') : undefined,
    },
    home: {} as never, lead: {} as never, wake: () => {}, submitted: () => {}, canAutoSend: () => false,
    draft: draft => { events.push(draft.reason); },
  });
  const say = (autoSend = true, text = '这部分再短一点') => coordinator.handleTranscript({ autoSend, text, target: { kind: 'home' } });
  coordinator.prepareHotkeyCapture();
  await say();
  await say();
  coordinator.prepareHotkeyCapture();
  await say(false);
  coordinator.prepareHotkeyCapture();
  coordinator.clearPendingContext();
  await say();
  coordinator.prepareHotkeyCapture();
  await coordinator.startCapture({ source: 'workbench', target: 'home', stagedImageIds: ['img'] });
  await say();
  coordinator.prepareHotkeyCapture();
  await coordinator.handleTranscript({ target: { kind: 'task', taskId: 'other' }, text: '这部分再短一点', autoSend: true });
  coordinator.prepareHotkeyCapture();
  await say(true, '解释“这部分再短一点”是什么意思');
  assert.deepEqual(events, ['仅修改选中内容', 'send_failed', 'review', 'send_failed', 'review', 'send_failed', 'send_failed']);
  coordinator.dispose();
});
