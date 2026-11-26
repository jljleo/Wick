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

  it('persists ordinary task drafts, create draft, and pending answers across reloads and cleans on delete', async () => {
    const first = await import(shellPath);
    const otherTask = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const otherSession = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const otherDraftKey = `${otherTask}/${otherSession}`;
    const answerKey = `${taskId}/${sessionId}/ffffffff-ffff-4fff-8fff-ffffffffffff`;

    first.useShell.getState().setDraft(first.CREATE_DRAFT_KEY, '刷新前的新建草稿');
    first.useShell.getState().setDraft(draftKey, '刷新前尚未发送的普通草稿');
    first.useShell.getState().setDraft(otherDraftKey, '任务 B 草稿');
    first.useShell.getState().setAnswers(answerKey, [{ questionId: '', text: '刷新前人工回答' }]);

    vi.resetModules();
    const reloaded = await import(shellPath);
    expect(reloaded.useShell.getState().drafts[reloaded.CREATE_DRAFT_KEY]).toBe('刷新前的新建草稿');
    expect(reloaded.useShell.getState().drafts[draftKey]).toBe('刷新前尚未发送的普通草稿');
    expect(reloaded.useShell.getState().drafts[otherDraftKey]).toBe('任务 B 草稿');
    expect(reloaded.useShell.getState().answers[answerKey]).toEqual([{ questionId: '', text: '刷新前人工回答' }]);

    // Deleting a task removes its drafts & answers while keeping unrelated tasks and create draft intact.
    expect(reloaded.useShell.getState().clearDrafts(`${taskId}/`)).toBe(true);
    vi.resetModules();
    const afterDelete = await import(shellPath);
    expect(afterDelete.useShell.getState().drafts[draftKey]).toBeUndefined();
    expect(afterDelete.useShell.getState().answers[answerKey]).toBeUndefined();
    expect(afterDelete.useShell.getState().drafts[otherDraftKey]).toBe('任务 B 草稿');
    expect(afterDelete.useShell.getState().drafts[afterDelete.CREATE_DRAFT_KEY]).toBe('刷新前的新建草稿');
  });

  it('drops corrupt or oversized persisted drafts and answers cleanly on load', async () => {
    const first = await import(shellPath);
    const otherSession = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const oversizedKey = `${taskId}/${otherSession}`;
    const validAnswerKey = `${taskId}/${sessionId}/req-1`;
    localStorage.setItem(first.DRAFTS_KEY, JSON.stringify({
      badKey: 'invalid',
      [oversizedKey]: 'x'.repeat(20001),
      [draftKey]: '合法草稿',
    }));
    localStorage.setItem(first.ANSWERS_KEY, JSON.stringify({
      badAnswerKey: [{ questionId: '', text: 'x' }],
      [validAnswerKey]: [{ questionId: '', text: '合法回答' }],
    }));

    vi.resetModules();
    const reloaded = await import(shellPath);
    expect(reloaded.useShell.getState().drafts).toEqual({ [draftKey]: '合法草稿' });
    expect(reloaded.useShell.getState().answers).toEqual({ [validAnswerKey]: [{ questionId: '', text: '合法回答' }] });
    expect(JSON.parse(localStorage.getItem(reloaded.DRAFTS_KEY) ?? '{}')).toEqual({ [draftKey]: '合法草稿' });
    expect(JSON.parse(localStorage.getItem(reloaded.ANSWERS_KEY) ?? '{}')).toEqual({
      [validAnswerKey]: [{ questionId: '', text: '合法回答' }],
    });
  });

  it('rolls back drafts and transactions symmetrically if persisting answers fails during clearDrafts', async () => {
    const first = await import(shellPath);
    const requestId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const otherTask = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const answerKey = `${taskId}/${sessionId}/${requestId}`;
    const otherAnswerKey = `${otherTask}/${sessionId}/${requestId}`;
    const tx = {
      kind: 'message' as const,
      requestId,
      taskId,
      sessionId,
      draftKey,
      text: '保留发送事务',
      originalDraft: '保留草稿',
      messageBaseline: 0,
      phase: 'uncertain' as const,
      error: '未知',
    };
    expect(first.useShell.getState().beginSend(tx)).toBe(true);
    first.useShell.getState().setDraft(draftKey, '保留草稿');
    first.useShell.getState().setAnswers(answerKey, [{ questionId: '', text: '保留回答' }]);
    first.useShell.getState().setAnswers(otherAnswerKey, [{ questionId: '', text: '无关任务回答' }]);

    const originalSetItem = Storage.prototype.setItem;
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === first.ANSWERS_KEY) throw new DOMException('answers write failed', 'QuotaExceededError');
      return originalSetItem.call(this, key, value);
    });

    expect(first.useShell.getState().clearDrafts(`${taskId}/`)).toBe(false);
    setItem.mockRestore();

    expect(first.useShell.getState().sendTransactions[draftKey]).toEqual(tx);
    expect(first.useShell.getState().drafts[draftKey]).toBe('保留草稿');
    expect(first.useShell.getState().answers[answerKey]).toEqual([{ questionId: '', text: '保留回答' }]);
    expect(first.useShell.getState().answers[otherAnswerKey]).toEqual([{ questionId: '', text: '无关任务回答' }]);
    expect(JSON.parse(localStorage.getItem(first.SEND_TRANSACTIONS_KEY) ?? '{}')).toEqual({ [draftKey]: tx });
    expect(JSON.parse(localStorage.getItem(first.DRAFTS_KEY) ?? '{}')).toEqual({ [draftKey]: '保留草稿' });
    expect(JSON.parse(localStorage.getItem(first.ANSWERS_KEY) ?? '{}')).toEqual({
      [answerKey]: [{ questionId: '', text: '保留回答' }],
      [otherAnswerKey]: [{ questionId: '', text: '无关任务回答' }],
    });
  });

  it('retains recently edited drafts by LRU order when exceeding 100 entries', async () => {
    const first = await import(shellPath);
    first.useShell.getState().setDraft(first.CREATE_DRAFT_KEY, '最早新建草稿');
    for (let i = 0; i < 100; i += 1) {
      const suffix = i.toString(16).padStart(12, '0');
      first.useShell.getState().setDraft(`11111111-1111-4111-8111-${suffix}/${sessionId}`, `draft-${i}`);
    }
    first.useShell.getState().setDraft(first.CREATE_DRAFT_KEY, '刚编辑过的新建草稿');

    vi.resetModules();
    const reloaded = await import(shellPath);
    expect(reloaded.useShell.getState().drafts[reloaded.CREATE_DRAFT_KEY]).toBe('刚编辑过的新建草稿');
    expect(Object.keys(reloaded.useShell.getState().drafts)).toHaveLength(100);
    expect(reloaded.useShell.getState().drafts[`11111111-1111-4111-8111-${'0'.padStart(12, '0')}/${sessionId}`]).toBeUndefined();
  });
});
