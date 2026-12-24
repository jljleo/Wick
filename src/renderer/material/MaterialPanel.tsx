import { useEffectEvent, useLayoutEffect, useRef, useState, type CompositionEvent } from 'react';
import { ArrowUpRight, Bookmark, BookmarkCheck, Copy, DocumentDownload, Expand, History, Layout, More, PinTack, X } from 'reicon-react';
import type { CompanionEvent } from '../../electron/contract.ts';
import type { MaterialNote, MaterialPanelEvent } from '../../electron/material-contract.ts';
import { Button } from '../components/ui/button.tsx';
import { Popover, PopoverContent, PopoverMenuItem, PopoverTrigger } from '../components/ui/popover.tsx';
import { useCopyFeedback } from '../hooks/use-copy-feedback.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { useMaterial } from './use-material.ts';
import { MaterialImage, copyImage } from './MaterialImage.tsx';
import './material.css';

type Command = Extract<MaterialPanelEvent, { kind: 'material-command' }>['command'];
type Candidate = { start: number; end: number; text: string };
const historyTime = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

function selection(editor: HTMLTextAreaElement | null, text: string) {
  if (!editor || editor.selectionStart === editor.selectionEnd) return;
  // textarea 将 CRLF 显示为一个换行，宿主按来源字符串的 UTF-16 偏移取选区。
  const offset = (index: number) => {
    if (!text.includes('\r\n')) return index;
    let i = 0;
    for (let n = 0; n < index; n++) i += text.startsWith('\r\n', i) ? 2 : 1;
    return i;
  };
  return { start: offset(editor.selectionStart), end: offset(editor.selectionEnd) };
}

export function MaterialPanel() {
  const { view, layout, setLayout, composing, busy, status, notice, error, setError,
    saveError, edit, flush, run, retry, setNotice } = useMaterial();
  const editor = useRef<HTMLTextAreaElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [selected, setSelected] = useState(false);
  const [menu, setMenu] = useState(false);
  const [candidate, setCandidate] = useState<Candidate>();
  const [note, setNote] = useState<MaterialNote>();
  const [showNotes, setShowNotes] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [version, setVersion] = useState<number>();
  const [region, setRegion] = useState<MaterialNote['region']>();
  const pendingClose = useRef(false);
  const capture = useRef<{ id: string; text: string; range: ReturnType<typeof selection> } | null>(null);
  const clipboard = useCopyFeedback();
  const preview = view?.history.find(entry => entry.version === version);
  const text = preview?.text ?? (view?.editable ? view.text : view?.original) ?? '';
  const locked = !!busy || !!candidate || !!note || !!preview || (confirmReload && !!saveError);
  const previous = view?.history.find(entry => entry.text !== view.text);

  function keepNote() {
    setError('请先添加或取消批注。');
    void getDesktopApi().materialPanel({ action: 'stay' }).catch(() => {});
  }

  function close() {
    if (composing.current) {
      pendingClose.current = true;
      return;
    }
    if (note?.body.trim()) return keepNote();
    void run({ action: 'close' });
  }

  function restore(target: number) {
    if (!view || !view.editable) return;
    void run({ action: 'restore', version: target, revision: view.revision }, () => {
      setVersion(undefined);
      setSelected(false);
    });
  }

  function command(name: Command) {
    if (!view || composing.current || locked || showNotes) return;
    if (name === 'undo') {
      if (view.editable) void run({ action: 'undo' }, () => setSelected(false));
      return;
    }
    if (name !== 'quote' && !view.editable) return;
    const range = selection(editor.current, text);
    if (!range || range.end - range.start > 8000) {
      setError(range ? '选区不能超过 8000 个字符。' : '请先选中正文。');
      return;
    }
    const input = { ...range, revision: view.revision };
    if (name === 'quote') void run({ ...input, action: 'quote' });
    else void run({ ...input, action: 'rewrite', style: name }, result => {
      if (name === 'alternative') {
        if (!result.candidate) throw new Error(result.notice || '未收到候选文字。');
        setCandidate({ ...range, text: result.candidate });
      } else setSelected(false);
    });
  }

  function cancelCandidate() {
    setCandidate(undefined);
    editor.current?.focus();
  }

  const onEvent = useEffectEvent((event: CompanionEvent) => {
    if (event.kind === 'material-layout') setLayout(event.layout);
    if (event.kind === 'material-close') close();
    if (event.kind === 'material-capture') {
      capture.current = view && !locked && !composing.current && !showNotes && !menu
        ? { id: event.captureId, text, range: selection(editor.current, text) } : null;
    }
    if (event.kind === 'material-command') {
      const saved = capture.current;
      if (!saved || saved.id !== event.captureId) return;
      capture.current = null;
      const range = selection(editor.current, text);
      if (saved.text !== text || saved.range?.start !== range?.start || saved.range?.end !== range?.end
        || composing.current || locked || showNotes || menu) {
        setError('内容或选区已变化，请重新选中正文。');
        return;
      }
      command(event.command);
    }
  });
  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || composing.current
      || event.defaultPrevented || event.repeat || menu) return;
    event.preventDefault();
    if (confirmReload) setConfirmReload(false);
    else if (candidate) cancelCandidate();
    else if (note) {
      if (note.body.trim()) setError('请先添加或取消批注。');
      else setNote(undefined);
    } else if (showNotes) setShowNotes(false);
    else if (preview) setVersion(undefined);
    else if (layout?.focused) void run({ action: 'focus', enabled: false });
    else close();
  });

  useLayoutEffect(() => {
    const unsubscribe = getDesktopApi().onCompanionEvent(onEvent);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', escape);
      unsubscribe();
    };
  }, []);

  function annotate() {
    const range = selection(editor.current, text);
    if (range && range.end - range.start > 2000) {
      setError('批注选区不能超过 2000 个字符。');
      return;
    }
    setError('');
    setNote({ body: '', ...(range ? { quote: text.slice(range.start, range.end) } : region ? { region } : {}) });
  }

  function copy() {
    if (image.current && !saveError) {
      void copyImage(image.current).then(() => setNotice('已复制图片'), () => setError('复制图片失败。'));
      return;
    }
    const notes = showNotes || saveError ? view?.notes ?? [] : [];
    const bodies = notes.map(item => [item.quote, item.body].filter(Boolean).join('\n'));
    void clipboard.copy([showNotes && !saveError ? '' : text, ...bodies].filter(Boolean).join('\n\n'));
  }

  function finishComposition(event: CompositionEvent) {
    const input = event.target;
    if (input instanceof HTMLTextAreaElement && input === editor.current && view?.editable && input.value !== text) {
      edit({ text: input.value });
    }
    composing.current = false;
    if (pendingClose.current) {
      pendingClose.current = false;
      if (note && input instanceof HTMLTextAreaElement && input.value.trim()) {
        setNote({ ...note, body: input.value });
        keepNote();
        return;
      }
      close();
    } else void flush();
  }

  const closeButton = <Button variant="ghost" size="icon" aria-label="关闭" title="关闭" onClick={close}><X size={18} /></Button>;
  if (!view || !layout) return <main className="material-panel">
    <header className="app-topbar flex justify-end">{closeButton}</header>
    {error ? <div role="alert">{error} <Button onClick={retry}>重新加载</Button></div> : <span role="status">正在读取资料…</span>}
  </main>;

  return <main className="material-panel" aria-label="资料"
    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={finishComposition}>
    <header className="app-topbar flex items-center gap-1">
      <h1 className="min-w-0 flex-1 truncate font-semibold" title={view.title}>{view.title}</h1>
      <Button variant="ghost" size="icon" aria-label={layout.pinned ? '取消置顶' : '置顶'} title={layout.pinned ? '取消置顶' : '置顶'}
        aria-pressed={layout.pinned} disabled={!!busy} onClick={() => void run({ action: 'pin', pinned: !layout.pinned })}>
        <PinTack size={18} />
      </Button>
      <Popover open={menu} onOpenChange={setMenu}>
        <PopoverTrigger asChild><Button variant="ghost" size="icon" aria-label="更多操作" title="更多操作"><More size={18} /></Button></PopoverTrigger>
        <PopoverContent align="end" className="w-40 overflow-y-auto max-h-[var(--radix-popover-content-available-height)]"
          onClick={() => setMenu(false)}>
          <PopoverMenuItem disabled={!!busy || layout.count < 2} onClick={() => void run({ action: 'arrange' })}><Layout size={16} />并排展示</PopoverMenuItem>
          <PopoverMenuItem disabled={!!busy} onClick={() => void run({ action: 'focus', enabled: !layout.focused })}><Expand size={16} />{layout.focused ? '退出专注' : '专注阅读'}</PopoverMenuItem>
          {view.editable && <PopoverMenuItem disabled={locked} onClick={() => void run({ action: 'export', revision: view.revision })}><DocumentDownload size={16} />另存为…</PopoverMenuItem>}
          {view.editable && <PopoverMenuItem disabled={locked || (!view.history.length && !status)} onClick={() => void run({ action: 'history' }, result => {
            if (!result.view?.history.length) throw new Error('还没有历史版本。');
            setShowNotes(false);
            setSelected(false);
            setVersion(result.view.history[0]?.version);
          })}><History size={16} />历史版本</PopoverMenuItem>}
        </PopoverContent>
      </Popover>
      {closeButton}
    </header>
    <div className="material-meta">
      <button className="min-w-0 truncate" title={view.origin} aria-label="回到来源" disabled={!!busy}
        onClick={() => void run({ action: 'source' })}>{view.origin} <ArrowUpRight className="inline" size={14} /></button>
      {!view.editable && <span>只读</span>}
      {layout.focused && <button onClick={() => void run({ action: 'focus', enabled: false })}>退出专注</button>}
      <span role="status" className="ml-auto">{busy === 'rewrite' ? '改写中…' : status}</span>
    </div>
    {preview && <div className="flex items-center gap-1">
      <select aria-label="历史版本" className="min-w-0 flex-1 text-[12px]" title={new Date(preview.at).toLocaleString()} value={preview.version} onChange={event => setVersion(Number(event.target.value))}>
        {view.history.map(entry => <option key={entry.version} value={entry.version}>{historyTime.format(new Date(entry.at))} · v{entry.version}</option>)}
      </select>
      <Button size="sm" variant="ghost" onClick={() => setVersion(undefined)}>返回当前稿</Button>
      <Button size="sm" disabled={!!busy} onClick={() => restore(preview.version)}>恢复正文</Button>
    </div>}
    {showNotes ? <section className="material-reader" aria-label="全部批注">
      {view.notes.map((item, index) => <article key={index}>
        {item.quote && <blockquote>{item.quote}</blockquote>}
        {item.region && <span>区域 {index + 1}</span>}
        <p>{item.body}</p>
        <Button variant="ghost" size="xs" disabled={!!busy} onClick={() => edit({ notes: view.notes.filter((_, i) => i !== index) }, true)}>移除批注</Button>
      </article>)}
    </section> : view.image ? <MaterialImage image={image} title={view.title} src={view.image}
      region={region} onRegion={setRegion} notes={view.notes} disabled={locked} />
    : <textarea key={preview?.version ?? 'current'} className="material-reader" ref={editor}
      aria-label={preview ? '历史正文' : view.editable ? '草稿' : '原文'} readOnly={locked || !view.editable}
      value={text} maxLength={100000} onChange={event => { if (!locked && view.editable) edit({ text: event.target.value }); }}
      onSelect={event => setSelected(!preview && event.currentTarget.selectionStart !== event.currentTarget.selectionEnd)} />}
    {candidate && <section className="material-tray" aria-label="候选写法">
      <p>{candidate.text}</p>
      <div className="flex justify-end gap-1">
        <Button size="sm" variant="ghost" onClick={cancelCandidate}>放弃</Button>
        <Button size="sm" variant="primary" disabled={!!busy} onClick={() => {
          const next = text.slice(0, candidate.start) + candidate.text + text.slice(candidate.end);
          if (next.length > 100000) return setError('采纳后正文超过 100000 个字符。');
          if (!edit({ text: next }, true)) return;
          setSelected(false);
          cancelCandidate();
        }}>采纳</Button>
      </div>
    </section>}
    {note && <section className="material-tray">
      {note.quote && <blockquote>{note.quote}</blockquote>}
      <textarea autoFocus aria-label="批注内容" placeholder="写批注" maxLength={2000} value={note.body} rows={2}
        onChange={event => setNote({ ...note, body: event.target.value })} />
      <div className="flex justify-end gap-1">
        <Button size="sm" variant="ghost" onClick={() => { setNote(undefined); setError(''); }}>取消</Button>
        <Button size="sm" variant="primary" disabled={!!busy || !note.body.trim()} onClick={() => {
          if (!edit({ notes: [...view.notes, { ...note, body: note.body.trim() }] }, true)) return;
          setNote(undefined);
          editor.current?.setSelectionRange(editor.current.selectionEnd, editor.current.selectionEnd);
          setSelected(false);
          setRegion(undefined);
          setError('');
        }}>添加批注</Button>
      </div>
    </section>}
    {saveError && <div role="alert">{confirmReload ? <>
      重新载入将丢弃本窗未保存的正文和批注。请先复制需要的内容。
      <div className="flex flex-wrap gap-1">
        <Button size="xs" disabled={!!busy} onClick={() => setConfirmReload(false)}>继续编辑</Button>
        <Button size="xs" variant="ghost" disabled={!!busy} onClick={() => void run({ action: 'reload' }, () => {
          setConfirmReload(false);
          setRegion(undefined);
          setSelected(false);
          setShowNotes(false);
        })}>放弃修改并载入</Button>
        <Button size="xs" variant="ghost" disabled={!!busy} onClick={() => void run({ action: 'discard' })}>放弃修改并关闭</Button>
      </div>
    </> : <>
      保存失败，{saveError}
      <div className="flex flex-wrap gap-1">
        <Button size="xs" disabled={!!busy} onClick={() => void flush()}>重试保存</Button>
        <Button size="xs" variant="ghost" disabled={locked} onClick={() => setConfirmReload(true)}>重新载入</Button>
      </div>
    </>}</div>}
    {error && <div role="alert">{error} <Button variant="ghost" size="xs" onClick={() => setError('')}>知道了</Button></div>}
    {(notice || clipboard.failed || clipboard.copied) && <div role="status">{clipboard.failed ? '复制失败' : clipboard.copied ? '已复制' : notice}</div>}
    <footer>
      {!locked && !showNotes && selected && <>
        <Button size="xs" variant="ghost" aria-label="引用到灵动岛" title="引用到灵动岛" onClick={() => command('quote')}>引用</Button>
        {view.editable && <>
          <Button size="xs" variant="ghost" onClick={() => command('shorten')}>改短</Button>
          <Button size="xs" variant="ghost" onClick={() => command('alternative')}>换种写法</Button>
        </>}
      </>}
      {!locked && !showNotes && <Button size="xs" variant="ghost" disabled={view.notes.length >= 50} onClick={annotate}>批注</Button>}
      {!locked && (showNotes || (!selected && view.notes.length > 0)) && <Button size="xs" variant="ghost"
        onClick={() => void run({ action: 'notes' }, () => { setShowNotes(!showNotes); setSelected(false); })}>{showNotes ? '返回正文' : '查看批注 ' + view.notes.length}</Button>}
      {!locked && !showNotes && !selected && view.editable && previous && <Button size="xs" variant="ghost" onClick={() => command('undo')}>撤销</Button>}
      <span className="flex-1" />
      <Button size="icon" variant="ghost" aria-label="复制" title="复制" disabled={showNotes ? !view.notes.length : !text && !view.image && !saveError} onClick={copy}>
        <Copy size={16} />
      </Button>
      <Button size="icon" variant="ghost" disabled={locked} aria-pressed={view.kept}
        aria-label={view.kept ? '从成果撤下' : '保留为成果'} title={view.kept ? '从成果撤下' : '保留为成果'}
        onClick={() => void run({ action: 'keep', revision: view.revision, kept: !view.kept })}>
        {view.kept ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
      </Button>
    </footer>
  </main>;
}
