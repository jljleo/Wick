import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AlertCircle, Book, Check, ChevronDown, Clock, Code, Database, Document, Globe, Search, Sparkles, X } from 'reicon-react';
import type { TaskCard } from './island-tasks.ts';
import { HOME_VALUE } from './use-island-drafts.ts';

function TaskIcon({ card }: { card: TaskCard }) {
  const Icon = card.kind === 'codex' ? Code : /订单|数据|查询|SQL/i.test(card.title) ? Database
    : /浏览器|网页|网站/.test(card.title) ? Globe : /读|总结|学习/.test(card.title) ? Book : Document;
  return <span className="island-task-icon" data-tone={Icon === Code ? 'mint' : Icon === Document ? 'sand' : 'blue'}>
    <Icon size={19} strokeWidth={1.6} aria-hidden="true" />
  </span>;
}

function TaskStatus({ card }: { card: TaskCard }) {
  const alert = /失败|中断|未确认|待确认|待决定|断开|等待|待核对/.test(card.status);
  const Icon = alert ? AlertCircle : card.unread ? Sparkles : card.status === '已完成' ? Check : Clock;
  return <span className="island-task-state" data-tone={alert ? 'warning' : card.unread ? 'new' : undefined}>
    <Icon size={13} strokeWidth={1.6} aria-hidden="true" />{card.status}
  </span>;
}

export function TaskTitle({ card, onOpen, disabled }: { card: TaskCard; onOpen: () => void; disabled: boolean }) {
  return <button type="button" role="combobox" aria-expanded={false} aria-label="发送目标"
    className="island-task-trigger" title={card.title} onClick={onOpen} disabled={disabled}>
    <TaskIcon card={card} />
    <strong id="island-front-title">{card.title}</strong>
    <ChevronDown size={15} aria-hidden="true" />
  </button>;
}

type SwitchProps = { cards: TaskCard[]; current: string; onChoose: (id: string) => void };

export function TaskSearch({ cards, current, onChoose, onClose, onOptions }: SwitchProps & { onClose: () => void; onOptions?: () => void }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const matches = cards.filter(card => card.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const selected = Math.min(index, matches.length - 1);
  useLayoutEffect(() => { search.current?.focus(); }, []);
  useLayoutEffect(() => {
    list.current?.children[selected]?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  const navigate = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || !matches.length) return;
    if (event.key === 'Enter') onChoose(matches[selected]!.id);
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      setIndex((selected + (event.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length);
    } else return;
    event.preventDefault();
  };
  return <div className="island-task-search">
    <header><strong>切换任务</strong>
      <button type="button" className="island-slot-button" aria-label="关闭搜索" onClick={onClose}><X size={17} /></button>
    </header>
    <label><Search size={17} aria-hidden="true" />
      <input type="search" ref={search} value={query} placeholder="搜索任务" aria-label="搜索任务"
        aria-controls="island-task-results" aria-activedescendant={selected >= 0 ? 'task-option-' + selected : undefined}
        onChange={event => { setQuery(event.target.value); setIndex(0); }} onKeyDown={navigate} />
    </label>
    <div role="listbox" aria-label="所有任务" id="island-task-results" ref={list}>
      {matches.map((card, i) => (
        <button type="button" key={card.id} id={'task-option-' + i} role="option" aria-selected={current === card.id}
          aria-label={'追问：' + card.title} aria-describedby={'task-state-' + i} data-active={selected === i || undefined}
          onClick={() => onChoose(card.id)}>
          <TaskIcon card={card} /><strong>{card.title}</strong>{current === card.id && <small>当前</small>}
          <span id={'task-state-' + i}><TaskStatus card={card} /></span>
        </button>
      ))}
    </div>
    {!matches.length && <p role="status">没有找到相关任务</p>}
    {!query && <footer>
      <button type="button" onClick={() => onChoose(HOME_VALUE)}>问 Wick</button>
      {onOptions && <button type="button" onClick={onOptions}>对话选项</button>}
    </footer>}
  </div>;
}

export function TaskSides({ cards, current, onChoose, disabled }: SwitchProps & { disabled: boolean }) {
  const lastWheel = useRef(-Infinity);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  if (cards.length < 2) return null;
  const index = cards.findIndex(item => item.id === current);
  const move = (step: number) => onChoose(cards[(index + step + cards.length) % cards.length]!.id);
  return <>{(cards.length === 2 ? [1] : [-1, 1]).map(step => {
    const card = cards[(index + step + cards.length) % cards.length]!;
    return <button type="button" key={step} data-testid="island-side-task" data-island-hit="true"
      className="island-side-task" data-side={step < 0 ? 'left' : 'right'} disabled={disabled}
      aria-label={card.title + '，' + card.status} title={card.title}
      onPointerDown={event => {
        swiped.current = false;
        if (event.pointerType === 'touch') {
          touch.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      }}
      onPointerCancel={() => { touch.current = null; }}
      onPointerUp={event => {
        const start = touch.current;
        touch.current = null;
        if (!start || disabled) return;
        const dx = start.x - event.clientX;
        const dy = start.y - event.clientY;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
        swiped.current = true;
        move(Math.sign(Math.abs(dx) > Math.abs(dy) ? dx : dy));
      }}
      onClick={event => {
        if (!swiped.current || event.detail === 0) move(step);
        swiped.current = false;
      }}
      onWheel={event => {
        if (disabled || event.ctrlKey || event.metaKey || event.timeStamp - lastWheel.current < 240) return;
        const amount = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        if (Math.abs(amount) < (event.deltaMode === 0 ? 6 : 1)) return;
        lastWheel.current = event.timeStamp;
        move(Math.sign(amount));
      }}>
      <TaskIcon card={card} /><strong>{card.title}</strong><TaskStatus card={card} />
    </button>;
  })}</>;
}
