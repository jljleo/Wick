import { memo, useLayoutEffect, useReducer, type ReactNode } from 'react';
import { AlertCircle, ArrowUp, Check, Copy } from 'reicon-react';
import type { HomeError, HomeMessage } from '../core/home.ts';
import type { CompactNotice } from './CompactStatus.tsx';
import type { Conversation } from './conversation.ts';
import { Markdown } from './markdown.tsx';
import { ErrorDetails, modelReasons } from './model-errors.tsx';
import { Button, Textarea } from './ui/basic.tsx';
import { IconButton } from './ui/controls.tsx';

const reasons: Record<HomeError, string> = {
  ...modelReasons,
  offline: '服务暂不可用，请稍后重试或检查网络和代理。', timeout: '模型响应超时，请稍后重试。',
  limited: '请求受限，请检查额度或稍后再问。', reconnect: '连接已失效，请重新连接服务商。',
  empty: '没有可用的模型，请打开模型设置。', unavailable: '默认模型不可用，请检查模型设置。',
  truncated: '回答超出输出上限，请缩小问题范围或更换模型。',
  context: '对话超过当前模型的上下文容量，请缩短输入或选择更大窗口的模型。',
  recovery: '会话恢复失败。已保留历史，暂时无法继续对话。', history: '无法读取对话记录，请检查本机存储。',
  storage: '无法读写本机对话，请检查文件权限和磁盘空间。', permission: '请先完成权限设置。',
  invalid: '消息无效，请检查输入。', auth: '请先完成模型授权。', unsupported: '当前模型暂不支持对话。',
  stale: '本轮已结束或已变化，未执行这次操作。', cancelled: '请求已取消。', interrupted: '会话进程已中断。',
  busy: '正在更新模型设置，请稍后发送。', unsafe: '无法使用这个模型配置。', closing: 'Wick 正在退出。',
};

const compactReasons: Record<HomeError, string> = {
  ...reasons,
  'missing-session': '服务商未收到会话标识，请切换服务商。',
  'model-not-found': '未找到模型或服务地址，请切换服务商。',
};

export function compactState(chat: Conversation): CompactNotice | undefined {
  if (chat.readError || chat.state?.blocked) return;
  const playback = chat.state?.speech.playback;
  if (playback?.phase === 'playing' || playback?.phase === 'synthesizing') {
    const earlier = chat.items.at(-1)?.id !== playback.answerId;
    const playing = playback.phase === 'playing';
    return {
      marker: earlier ? 'earlier' : playing ? 'playing' : 'completed',
      text: earlier ? (playing ? '播报旧回答' : '旧回答') : (playing ? '正在播报' : '已回答'),
      status: 'answering', playing,
    };
  }
  if (chat.stopping) return { marker: 'stopping', text: '正在停止' };
  if (chat.state?.running) return { marker: 'thinking', text: '正在思考', status: 'thinking' };
  switch (chat.notice?.marker) {
    case 'interrupted': return { marker: 'interrupted', text: '已中断' };
    case 'stopped': return { marker: undefined, text: '已停止' };
    case 'completed': return { marker: 'completed', text: '已回答' };
  }
}

function ArtifactName({ name, remaining }: { name: string; remaining: number }) {
  const suffix = name.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '';
  return <span className="artifact-name">
    <bdi>{name.slice(0, name.length - suffix.length)}</bdi>{suffix}
    {remaining > 0 && <span>另 {remaining} 件</span>}
  </span>;
}

export function ResultMessage({ title, detail, completed }: { title: string; detail: ReactNode; completed?: boolean }) {
  const Icon = completed ? Check : AlertCircle;
  return <><strong><Icon size={15} aria-hidden="true" />{title}</strong>{detail}</>;
}

export function compactResult(chat: Conversation) {
  const notice = chat.notice;
  if (!notice) return null;
  const last = chat.items.at(-1);
  let title, detail;
  switch (notice.marker) {
    case 'failed':
      title = '回答失败';
      detail = last?.runId === notice.runId && last.status === 'failed' && last.error
        ? compactReasons[last.error] : '展开查看详情。';
      break;
    case 'error':
      title = '对话异常';
      detail = compactReasons[notice.error];
      break;
    case 'unavailable':
      title = '语音不可用';
      detail = '仍可阅读文字。';
      break;
    case 'completed': {
      if (last?.runId !== notice.runId || last.role !== 'assistant' || last.status !== 'completed') return null;
      const files = last.artifacts;
      if (!files?.[0]) return null;
      title = '已交付';
      detail = <ArtifactName name={files[0]} remaining={files.length - 1} />;
      break;
    }
    default: return null;
  }
  return <div id="island-result" role="status" data-marker={notice.marker}>
    <ResultMessage title={title} detail={detail} completed={notice.marker === 'completed'} />
  </div>;
}

function outcome(message: HomeMessage) {
  switch (message.status) {
    case 'failed': {
      const error = message.error ?? 'model';
      return <>
        <strong><AlertCircle size={15} aria-hidden="true" />回答失败</strong>
        <span>{reasons[error]}<ErrorDetails error={error} /></span>
      </>;
    }
    case 'interrupted': return '已中断';
    case 'stopped': return '已停止';
    default: return null;
  }
}

function syncThreadFade(list: HTMLElement) {
  const top = list.scrollTop;
  list.toggleAttribute('data-fade-top', top > 1);
  let fragment = '';
  if (top > 1 && list.scrollHeight - top <= list.clientHeight + 1) {
    for (let row = list.lastElementChild; row instanceof HTMLElement; row = row.previousElementSibling) {
      if (row.offsetTop >= top) continue;
      const remaining = row.offsetTop + row.offsetHeight - top;
      if (remaining > 12 && remaining < 40) {
        fragment = Math.ceil(remaining) + 'px';
      } else if (remaining >= 40) {
        const bubble = row.querySelector<HTMLElement>('.bubble');
        if (!bubble) break;
        if (bubble.offsetTop < top && bubble.offsetTop + bubble.offsetHeight > top + 40) {
          const viewport = list.getBoundingClientRect().top;
          const range = document.createRange();
          range.selectNodeContents(bubble);
          for (const rect of range.getClientRects()) {
            const start = rect.top - viewport;
            if (start < 12 || !rect.width) continue;
            fragment = Math.floor(start) + 'px';
            break;
          }
        }
      }
      break;
    }
  }
  list.style.setProperty('--fragment', fragment);
}

function followComposerResize(list: HTMLDivElement) {
  let width = list.clientWidth;
  let height = list.clientHeight;
  let following = true;
  const track = () => {
    following = list.scrollHeight - list.scrollTop <= list.clientHeight + 1;
    syncThreadFade(list);
  };
  list.addEventListener('scroll', track);
  const observer = new ResizeObserver(() => {
    const narrower = list.clientWidth < width;
    const shorter = list.clientHeight < height;
    if (narrower ? following : shorter && list.scrollHeight - list.scrollTop <= height + 1) {
      list.scrollTop = list.scrollHeight;
    }
    width = list.clientWidth;
    height = list.clientHeight;
    track();
  });
  observer.observe(list);
  syncThreadFade(list);
  return () => {
    observer.disconnect();
    list.removeEventListener('scroll', track);
  };
}

const MessageItem = memo(function MessageItem({ message: m, grouped, showStatus, copied, onCopy, onResend, multiple }: {
  message: HomeMessage; grouped: boolean; showStatus: boolean; copied: boolean; onCopy(id: string): void;
  onResend?: (id: string) => void; multiple: boolean;
}) {
  const user = m.role === 'user';
  const CopyIcon = copied ? Check : Copy;
  const status = showStatus && outcome(m);
  return <article data-message={m.id} data-role={m.role} data-continues={grouped || undefined}
    aria-label={user ? '你' : 'Wick'}>
    <div className="message-line">
      <div className="bubble" dir="auto">{user ? m.text : <Markdown text={m.text} />}</div>
      {user && <div className="message-actions" data-copied={copied || undefined}>
        <IconButton label={copied ? '已复制' : '复制消息'} onClick={() => onCopy(m.id)}>
          <CopyIcon size={16} aria-hidden="true" />
        </IconButton>
      </div>}
    </div>
    {status && <div className="outcome" data-status={m.status}>
      {status}
      {onResend && <Button className="resend" onClick={event => {
        event.currentTarget.closest<HTMLElement>('#thread')?.focus({ preventScroll: true });
        onResend(m.id);
      }}>{multiple ? '仅重新发送最后一条' : '重新发送'}</Button>}
    </div>}
  </article>;
});

export function History({ chat, visible, modelReady }: { chat: Conversation; visible: boolean; modelReady: boolean }) {
  const resendableId = visible && modelReady ? chat.resendableId : undefined;
  const playback = chat.state?.speech.playback;
  const id = playback?.phase === 'waiting' ? playback.id : undefined;
  const answerId = playback?.answerId;
  const answer = id && chat.items.find(item => item.role === 'assistant' && item.id === answerId);
  useLayoutEffect(() => {
    if (!visible || !id || !answer || answer.status !== 'completed') return;
    let frame = requestAnimationFrame(function painted() {
      const bubble = document.querySelector<HTMLElement>('[data-message="' + answer.id + '"] .bubble');
      if (!bubble || bubble.closest('[inert]')) return;
      if (!bubble.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
        frame = requestAnimationFrame(painted);
        return;
      }
      frame = requestAnimationFrame(() => chat.presented(answer.id, id));
    });
    return () => cancelAnimationFrame(frame);
  }, [chat, visible, id, answer]);
  return <div id="thread" ref={followComposerResize} role="log" aria-label="对话记录" aria-live="polite" tabIndex={0}
    onScroll={e => { if (e.currentTarget.scrollTop < 40) void chat.older(); }}>
    {chat.more && <Button className="earlier" onClick={() => chat.older()}>查看更早的消息</Button>}
    {chat.items.map((m, i) => {
      const next = chat.items[i + 1];
      const sameRun = m.runId === next?.runId;
      const grouped = sameRun && m.role === next.role;
      return <MessageItem key={m.id} message={m} grouped={grouped} showStatus={!sameRun}
        onResend={resendableId === m.id ? chat.resend : undefined} multiple={m.runId === chat.items[i - 1]?.runId}
        copied={chat.copied === m.id} onCopy={chat.copy} />;
    })}
    {chat.state?.running && <div className="bubble pending" role="status"
      aria-label={chat.stopping ? '正在停止' : '正在思考'}>
      {chat.stopping ? '正在停止…' : <><i /><i /><i /></>}
    </div>}
  </div>;
}

export function ReadError({ chat }: { chat: Conversation }) {
  const error = chat.error ?? chat.readError ?? chat.state?.blocked;
  if (!error && chat.state?.speech.unavailable) return <div className="read-error" role="status">语音不可用，仍可阅读文字。</div>;
  if (!error) return null;
  return <div className="read-error" role="alert">{reasons[error]}
    {chat.readError && <Button onClick={() => { chat.error = undefined; void chat.refresh(); }}>重新读取记录</Button>}
  </div>;
}

export function StopExecution({ chat }: { chat: Conversation }) {
  if (!chat.state?.running) return null;
  return <IconButton className="stop-run" label="停止执行" disabled={chat.stopping} onClick={() => chat.stop()}>
    <span aria-hidden="true" />
  </IconButton>;
}

export function Composer({ chat }: { chat: Conversation }) {
  const [, renderComposer] = useReducer((version: number) => version + 1, 0);
  return <div className="composer">
    <ReadError chat={chat} />
    <div className="field">
      <Textarea aria-label="给 Wick 发消息" aria-description="Enter 发送，Shift+Enter 换行。发送时截取指针所在屏幕，当前模型可按需查看。"
        rows={1} autoComplete="off" spellCheck={false}
        placeholder={chat.state?.running ? '继续补充…' : '给 Wick 发消息…'}
        value={chat.draft} onValueChange={value => chat.edit(value, renderComposer)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          void chat.send();
        }} />
      <StopExecution chat={chat} />
      <IconButton label="发送" className="send" disabled={!chat.canSend} onClick={() => chat.send()}>
        <ArrowUp size={19} aria-hidden="true" />
      </IconButton>
    </div>
  </div>;
}

export function preserveReadingPosition(open: boolean) {
  const list = document.querySelector<HTMLElement>('section:not([inert]) #thread');
  const tail = list?.querySelector('article:last-of-type');
  const nearEnd = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 26;
  const anchor = !nearEnd && open && list
    ? [...list.querySelectorAll<HTMLElement>('article')].find(m => m.offsetTop + m.offsetHeight > list.scrollTop)
    : undefined;
  const gap = anchor && list ? anchor.offsetTop - list.scrollTop : 0;
  return (reveal?: string) => {
    const next = document.querySelector<HTMLElement>('section:not([inert]) #thread');
    if (!open || !next) return;
    const target = reveal && next.querySelector<HTMLElement>(`[data-message="${reveal}"] .outcome[data-status="failed"]`);
    if (target) {
      next.scrollTop = target.offsetTop - (next.clientHeight - target.offsetHeight) / 2;
    } else {
      const submitted = tail?.nextElementSibling?.matches('article[data-role="user"]');
      if (!submitted && anchor?.isConnected) {
        next.scrollTop = anchor.offsetTop - gap;
      } else {
        const answer = next.querySelector<HTMLElement>('article[data-role="assistant"]:last-child');
        if (answer && answer !== tail) {
          next.scrollTop = answer.offsetTop - parseFloat(getComputedStyle(next).paddingTop);
        } else if (!answer) {
          next.scrollTop = next.scrollHeight;
        }
      }
    }
    syncThreadFade(next);
  };
}
