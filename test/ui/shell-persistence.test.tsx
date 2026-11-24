import { beforeEach, describe, expect, it, vi } from 'vitest';

const shellPath = '../../src/renderer/stores/shell.ts';
const taskId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sessionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const draftKey = `${taskId}/${sessionId}`;

describe('shell transaction persistence', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  it('restores the original draft from a persisted uncertain transaction', async () => {
    const first = await import(shellPath);
    localStorage.setItem(first.SEND_TRANSACTIONS_KEY, JSON.stringify({
      [draftKey]: {
        kind: 'message',
        requestId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        taskId,
        sessionId,
        draftKey,
        text: '不要重复发送',
        originalDraft: '不要重复发送',
        messageBaseline: 0,
        phase: 'uncertain',
        error: '发送结果未确认',
      },
    }));
    vi.resetModules();

    const reloaded = await import(shellPath);
    expect(reloaded.useShell.getState().drafts[draftKey]).toBe('不要重复发送');
    expect(reloaded.useShell.getState().sendTransactions[draftKey]?.phase).toBe('uncertain');
  });

  it('refuses a new transaction when localStorage cannot durably store it', async () => {
    const { useShell } = await import(shellPath);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('storage disabled', 'QuotaExceededError');
    });

    const started = useShell.getState().beginSend({
      kind: 'message',
      requestId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      taskId,
      sessionId,
      draftKey,
      text: '不能提交',
      originalDraft: '不能提交',
      messageBaseline: 0,
      phase: 'sending',
      error: '',
    });

    expect(started).toBe(false);
    expect(useShell.getState().sendTransactions).toEqual({});
    setItem.mockRestore();
  });

  it('keeps the sending transaction when its update cannot be persisted', async () => {
    const { useShell } = await import(shellPath);
    useShell.getState().beginSend({
      kind: 'message',
      requestId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      taskId,
      sessionId,
      draftKey,
      text: '不能丢锁',
      originalDraft: '不能丢锁',
      messageBaseline: 0,
      phase: 'sending',
      error: '',
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('storage disabled', 'QuotaExceededError');
    });

    const updated = useShell.getState().updateSend(draftKey, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', {
      phase: 'uncertain',
      error: '发送结果未确认',
    });

    expect(updated).toBe(false);
    expect(useShell.getState().sendTransactions[draftKey]?.phase).toBe('sending');
    setItem.mockRestore();
  });

  it('keeps the sending transaction when clearing it cannot be persisted', async () => {
    const { useShell } = await import(shellPath);
    useShell.getState().beginSend({
      kind: 'message',
      requestId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      taskId,
      sessionId,
      draftKey,
      text: '不能提前解锁',
      originalDraft: '不能提前解锁',
      messageBaseline: 0,
      phase: 'uncertain',
      error: '发送结果未确认',
    });
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('storage disabled', 'QuotaExceededError');
    });

    const cleared = useShell.getState().clearSend(draftKey, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');

    expect(cleared).toBe(false);
    expect(useShell.getState().sendTransactions[draftKey]).toBeDefined();
    removeItem.mockRestore();
  });

  it('drops and cleans invalid persisted transactions while restoring the valid entry', async () => {
    const first = await import(shellPath);
    const otherSession = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const validDraftKey = `${taskId}/${otherSession}`;
    const valid = {
      kind: 'message',
      requestId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      taskId,
      sessionId: otherSession,
      draftKey: validDraftKey,
      text: '有效事务',
      originalDraft: '有效事务',
      messageBaseline: 12,
      phase: 'uncertain',
      error: '发送结果未确认',
    };
    localStorage.setItem(first.SEND_TRANSACTIONS_KEY, JSON.stringify({
      invalidUuid: { ...valid, requestId: 'not-a-uuid' },
      invalidTask: { ...valid, taskId: 'not-a-uuid', draftKey: 'not-a-uuid/other-session' },
      invalidSession: { ...valid, sessionId: 'not-a-uuid', draftKey: 'invalid-session' },
      mismatchedKey: { ...valid, draftKey: 'another-draft' },
      negativeBaseline: { ...valid, messageBaseline: -1 },
      fractionalBaseline: { ...valid, messageBaseline: 1.5 },
      invalidIntervention: { ...valid, kind: 'intervention' },
      legacyOwner: { ...valid, draftKey: 'legacy-owner', owner: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
      [validDraftKey]: valid,
    }));
    vi.resetModules();

    const reloaded = await import(shellPath);
    expect(reloaded.useShell.getState().sendTransactions).toEqual({ [validDraftKey]: valid });
    expect(reloaded.useShell.getState().drafts).toEqual({ [validDraftKey]: '有效事务' });
    expect(JSON.parse(localStorage.getItem(reloaded.SEND_TRANSACTIONS_KEY) ?? '{}')).toEqual({
      [validDraftKey]: valid,
    });
  });

  it('removes a non-object transaction root instead of retaining corrupt storage', async () => {
    for (const invalid of ['[]', 'null', 'false', '42']) {
      localStorage.clear();
      const first = await import(shellPath);
      localStorage.setItem(first.SEND_TRANSACTIONS_KEY, invalid);
      vi.resetModules();

      const reloaded = await import(shellPath);
      expect(reloaded.useShell.getState().sendTransactions).toEqual({});
      expect(localStorage.getItem(reloaded.SEND_TRANSACTIONS_KEY)).toBeNull();
    }
  });

  it('restores valid transaction target metadata and drops malformed target objects', async () => {
    const first = await import(shellPath);
    const interveneKey = `${taskId}/intervene`;
    const otherSession = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const messageKey = `${taskId}/${otherSession}`;
    const validWithTarget = {
      kind: 'intervention',
      requestId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      taskId,
      sessionId,
      draftKey: interveneKey,
      text: '带着目标继续',
      originalDraft: '带着目标继续',
      messageBaseline: 2,
      target: { browserId: 'chrome-main', tabId: 11 },
      phase: 'not-applied',
      error: '调整未生效',
    };
    const invalidTarget = {
      kind: 'message',
      requestId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      taskId,
      sessionId: otherSession,
      draftKey: messageKey,
      text: '坏目标',
      originalDraft: '坏目标',
      messageBaseline: 0,
      target: { browserId: 'chrome-main', tabId: -1 },
      phase: 'uncertain',
      error: '未知',
    };
    localStorage.setItem(first.SEND_TRANSACTIONS_KEY, JSON.stringify({
      [interveneKey]: validWithTarget,
      [messageKey]: invalidTarget,
    }));
    vi.resetModules();

    const reloaded = await import(shellPath);
    expect(reloaded.useShell.getState().sendTransactions).toEqual({ [interveneKey]: validWithTarget });
    expect(reloaded.useShell.getState().drafts).toEqual({ [interveneKey]: '带着目标继续' });
  });
});
