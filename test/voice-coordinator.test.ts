import assert from 'node:assert/strict';
import test from 'node:test';
import { VoiceCoordinator } from '../src/electron/voice-coordinator.ts';

test('S07-11：Home 派活播简短回执，直答播原句，任务语音按 run 隔离', async () => {
  const spoken: string[] = [];
  const submitted: string[] = [];
  let homeResult = {
    detail: { home: { id: 'home' }, messages: [{ text: '直接回答' }], events: [], runs: [{ id: 'home-run' }], taskRefs: [], messageCursor: 0 },
    dispatchedTaskIds: ['a', 'b'], continuedTaskId: null as string | null,
  };
  const voice = {
    isCapturing: () => false,
    startCapture: async () => {},
    getState: () => ({}),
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
  assert.deepEqual(spoken, ['已为你启动 2 个后台任务']);
  homeResult = { ...homeResult, dispatchedTaskIds: [], continuedTaskId: 'task-1' };
  await coordinator.handleTranscript({ autoSend: true, text: '继续', target: { kind: 'home' } } as never);
  assert.equal(spoken.at(-1), '已续接到任务：报告');
  homeResult = { ...homeResult, continuedTaskId: null };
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
          dispatchedTaskIds: [], continuedTaskId: null,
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
          dispatchedTaskIds: [], continuedTaskId: null,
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
        dispatchedTaskIds: [], continuedTaskId: null,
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
