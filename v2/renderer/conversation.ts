import {
  commandForText, type HomeBridge, type HomeError, type HomeMessage, type HomeRequest, type HomeState,
} from '../core/home.ts';

export type Conversation = ReturnType<typeof conversation>;

function sameMessage(a: HomeMessage, b: HomeMessage) {
  return a.seq === b.seq && a.id === b.id && a.runId === b.runId && a.role === b.role &&
    a.status === b.status && a.error === b.error && a.text === b.text && a.time === b.time &&
    a.artifacts?.length === b.artifacts?.length &&
    (!a.artifacts || a.artifacts.every((item, i) => item === b.artifacts?.[i]));
}

type Notice =
  | { marker: 'failed'; runId: string }
  | { marker: 'completed' | 'stopped' | 'interrupted'; runId: string }
  | { marker: 'error'; error: HomeError }
  | { marker: 'unavailable' };

export function conversation(bridge: HomeBridge, changed: () => void, isOpen = () => false) {
  let epoch = 0;
  let revision = 0;
  let edit = 0;
  let sending: number | undefined;
  let pendingSends = 0;
  let retiredFailure: string | undefined;
  let loading: Promise<void> | undefined;
  let revealRun: string | undefined;
  let revealMessage: string | undefined;
  let noticeVersion = 0;
  let lastFailure: string | undefined;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let acknowledged: string | undefined;
  let copying: ReturnType<typeof setTimeout> | undefined;
  const chat = {
    draft: '', items: [] as HomeMessage[], more: false, stopping: false,
    state: undefined as HomeState | undefined, error: undefined as HomeError | undefined,
    readError: undefined as HomeError | undefined, copied: undefined as string | undefined,
    notice: undefined as Notice | undefined,
    pulseFailure(runId: string) {
      if (lastFailure === runId) return;
      if (chat.items.at(-1)?.runId !== runId && chat.items.some(item => item.runId === runId)) return;
      lastFailure = runId;
      show({ marker: 'failed', runId });
      changed();
    },
    clearNotice() {
      noticeVersion++;
      clearTimeout(noticeTimer);
      chat.notice = undefined;
    },
    requestReveal(runId: string | undefined) {
      revealRun = runId;
      revealMessage = undefined;
    },
    takeReveal() {
      const id = revealMessage;
      revealMessage = undefined;
      return id;
    },
    get canSend() {
      return !!chat.state && !chat.state.blocked && !chat.readError && !chat.stopping &&
        edit !== sending && !!chat.draft.trim();
    },
    get resendableId() {
      const last = chat.items.at(-1);
      if (!chat.state || chat.state.blocked || chat.readError || chat.stopping || chat.state.running ||
        chat.state.recovering || pendingSends || last?.role !== 'user' || last.status !== 'failed') return;
      if (last.id !== retiredFailure) return last.id;
    },
    edit(text: string, renderComposer = changed) {
      const render = chat.error ? changed : renderComposer;
      chat.draft = text;
      chat.error = undefined;
      edit++;
      render();
    },
    async refresh() {
      const version = ++revision;
      const observed = noticeVersion;
      const previous = chat.state;
      let state: HomeState | undefined;
      const newest = chat.items.at(-1);
      let before: number | undefined;
      const fresh: HomeMessage[] = [];
      do {
        const result = await bridge.run({ type: 'read', before }).catch(() => undefined);
        if (version !== revision) return;
        if (result?.kind !== 'view') {
          chat.requestReveal(undefined);
          readFailed(result?.kind === 'error' ? result.error : 'history', observed);
          changed();
          return;
        }
        state ??= result.state;
        const { items, more } = result.page;
        fresh.unshift(...items);
        before = items[0]?.seq;
        if (!newest || !more || !before || before <= newest.seq + 1) {
          chat.readError = undefined;
          chat.state = state;
          if (!chat.items.length || !more) chat.more = more;
          if (observed === noticeVersion) updateNotice(previous, newest, state, fresh.at(-1));
          const split = before ?? 0;
          const prior: HomeMessage[] = [];
          const existing = new Map<string, HomeMessage>();
          for (const item of chat.items) {
            if (item.seq < split) prior.push(item);
            else existing.set(item.id, item);
          }
          const outcomes = new Map(fresh.map(m => [m.runId, m]));
          chat.items = prior.map(m => {
            const sameRun = outcomes.get(m.runId);
            return sameRun && (sameRun.status !== m.status || sameRun.error !== m.error)
              ? { ...m, status: sameRun.status, error: sameRun.error } : m;
          }).concat(fresh.map(m => {
            const old = existing.get(m.id);
            return old && sameMessage(old, m) ? old : m;
          }));
          if (revealRun) await locateFailure(version);
          if (version !== revision) return;
          changed();
          return;
        }
      } while (true);
    },
    older(): Promise<void> | undefined {
      const before = chat.items[0]?.seq;
      if (!chat.more || !before) return;
      return loading ??= loadPage(before, epoch);
    },
    async send() {
      if (!chat.canSend) return;
      const sent = edit;
      sending = sent;
      const command = commandForText({ operationId: crypto.randomUUID(), text: chat.draft }, chat.state!.running);
      await submit(command, sent);
    },
    async resend(id: string) {
      if (!id || id !== chat.resendableId) return;
      await submit({ type: 'resend', operationId: crypto.randomUUID(), id });
    },
    async stop() {
      if (!chat.state?.running || chat.stopping) return;
      await submit({ type: 'stop', runId: chat.state.running });
    },
    async presented(answerId: string, id: string) {
      const current = chat.state?.speech.playback;
      if (current?.phase !== 'waiting' || current.id !== id || current.answerId !== answerId || acknowledged === id) return;
      acknowledged = id;
      await bridge.run({ type: 'presented', answerId, id }).catch(() => {});
    },
    async silence() {
      const id = chat.state?.speech.playback?.id;
      if (id) await bridge.run({ type: 'silence', id }).catch(() => {});
    },
    async readAloud(answerId: string) {
      if (chat.state) await bridge.run({ type: 'read-aloud', answerId }).catch(() => {});
    },
    async copy(id: string) {
      const opened = epoch;
      const result = await bridge.run({ type: 'copy', id }).catch(() => undefined);
      if (opened !== epoch) return;
      if (result?.kind !== 'ok') actionFailed('history');
      else {
        clearTimeout(copying);
        chat.copied = id;
        copying = setTimeout(() => { chat.copied = undefined; changed(); }, 1500);
      }
      changed();
    },
    lock() {
      epoch++;
      revision++;
      lastFailure = undefined;
      pendingSends = 0;
      retiredFailure = undefined;
      clearTimeout(copying);
      chat.clearNotice();
      chat.requestReveal(undefined);
      loading = undefined;
      chat.items = [];
      chat.state = chat.error = chat.readError = chat.copied = sending = undefined;
      chat.more = chat.stopping = false;
    },
  };

  function show(notice: Notice) {
    chat.clearNotice();
    if (isOpen()) return;
    chat.notice = notice;
    noticeTimer = setTimeout(() => { chat.notice = undefined; changed(); }, 3500);
  }

  function actionFailed(error: HomeError) {
    chat.error = error;
    show({ marker: 'error', error });
  }

  function readFailed(error: HomeError, observed: number) {
    if (observed === noticeVersion && chat.readError !== error) show({ marker: 'error', error });
    const dictation = chat.state?.dictation;
    if (chat.state && dictation && 'preview' in dictation) {
      chat.state = { ...chat.state, dictation: { id: dictation.id, phase: dictation.phase } };
    }
    chat.readError = error;
  }

  function updateNotice(previous: HomeState | undefined, newest: HomeMessage | undefined,
    state: HomeState, last: HomeMessage | undefined) {
    const notice = chat.notice;
    const currentRun = state.running ?? last?.runId;
    if (notice && (
      (state.running && state.running !== previous?.running) ||
      ('runId' in notice && currentRun && currentRun !== notice.runId) ||
      (notice.marker === 'error' && notice.error !== state.blocked && notice.error !== chat.error) ||
      (notice.marker === 'unavailable' && !state.speech?.unavailable)
    )) chat.clearNotice();
    if (state.blocked && state.blocked !== previous?.blocked) return show({ marker: 'error', error: state.blocked });
    if (state.speech?.unavailable && !previous?.speech?.unavailable) {
      if (chat.notice?.marker !== 'failed' && chat.notice?.marker !== 'error') show({ marker: 'unavailable' });
      return;
    }
    if (!previous || state.running || !last) return;
    if (newest && (last.seq < newest.seq || (last.seq === newest.seq && newest.status !== 'running'))) return;
    const { status, role, runId } = last;
    if (status === 'stopped' || status === 'interrupted' || (status === 'completed' && role === 'assistant')) {
      show({ marker: status, runId });
    }
  }

  async function loadPage(before: number, opened: number) {
    const observed = noticeVersion;
    const result = await bridge.run({ type: 'read', before }).catch(() => undefined);
    if (opened !== epoch) return;
    loading = undefined;
    if (result?.kind === 'view') {
      chat.items = result.page.items.concat(chat.items);
      chat.more = result.page.more;
    } else readFailed('history', observed);
    changed();
  }

  async function locateFailure(version: number) {
    while (revealRun && version === revision) {
      const last = chat.items.findLast(item => item.runId === revealRun);
      if (last || !chat.more) {
        revealMessage = last?.status === 'failed' ? last.id : undefined;
        revealRun = undefined;
        return;
      }
      const before = chat.items[0]?.seq;
      await chat.older();
      if (version !== revision) return;
      if (chat.readError || !before || (chat.items[0]?.seq ?? before) >= before) revealRun = undefined;
    }
  }

  async function submit(command: HomeRequest, version?: number) {
    const opened = epoch;
    const stopping = command.type === 'stop';
    const submitting = command.type === 'send' || command.type === 'resend';
    const previous = chat.items.at(-1);
    if (submitting) pendingSends++;
    if (stopping) chat.stopping = true;
    else chat.clearNotice();
    chat.error = undefined;
    changed();
    const result = await bridge.run(command).catch(() => undefined);
    if (opened !== epoch) return;
    if (version === sending) sending = undefined;
    if (submitting) pendingSends--;
    if (result?.kind === 'saved' && previous?.status === 'failed' && previous.id === chat.items.at(-1)?.id) {
      retiredFailure = previous.id;
    }
    if (stopping) chat.stopping = false;
    if (result?.kind === (stopping ? 'ok' : 'saved')) {
      if (version === edit) chat.edit('');
    } else actionFailed(result?.kind === 'error' ? result.error : 'storage');
    changed();
    if (result?.kind !== 'saved') await chat.refresh();
  }
  return chat;
}
