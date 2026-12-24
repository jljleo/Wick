import { useEffect, useRef, useState } from 'react';
import type { MaterialAction, MaterialLayout, MaterialResult, MaterialView } from '../../electron/material-contract.ts';
import { applyDocumentTheme, getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';

function requireView(result: MaterialResult) {
  if (!result.view) throw new Error(result.notice || '资料不可用。');
  return result.view;
}

export function useMaterial() {
  const api = getDesktopApi();
  const current = useRef<MaterialView | undefined>(undefined);
  const [view, setView] = useState<MaterialView>();
  const [layout, setLayout] = useState<MaterialLayout>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState('');
  const operation = useRef('');
  const composing = useRef(false);
  const dirty = useRef(false);
  const focusVersion = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const writing = useRef<Promise<boolean> | undefined>(undefined);

  function publish(next: MaterialView) {
    current.current = next;
    setView(next);
  }

  useEffect(() => {
    let active = true;
    const onBlur = () => { focusVersion.current++; };
    window.addEventListener('blur', onBlur);
    setError('');
    void Promise.resolve().then(async () => {
      if (!active) return;
      const loaded = requireView(await api.materialPanel({ action: 'read' }));
      if (active) publish(loaded);
    }).catch(reason => { if (active) setError(formatUiError(reason).message); });
    return () => {
      active = false;
      window.removeEventListener('blur', onBlur);
      window.clearTimeout(timer.current);
    };
  }, [api, attempt]);

  const appearance = layout ?? view;
  useEffect(() => {
    if (appearance) applyDocumentTheme(appearance.theme, appearance.reduceMotion);
  }, [appearance?.theme, appearance?.reduceMotion]);

  function edit(change: Partial<Pick<MaterialView, 'text' | 'notes'>>, immediate = false) {
    if (operation.current || !current.current) return false;
    publish({ ...current.current, ...change });
    dirty.current = true;
    setStatus('待保存');
    setNotice('');
    window.clearTimeout(timer.current);
    if (!composing.current) {
      if (immediate) void flush();
      else timer.current = window.setTimeout(flush, 350);
    }
    return true;
  }

  async function save() {
    try {
      while (dirty.current && current.current && !composing.current) {
        const sent = current.current;
        setStatus('保存中…');
        const saved = requireView(await api.materialPanel({
          action: 'save', revision: sent.revision, notes: sent.notes,
          ...(sent.editable ? { text: sent.text } : {}),
        }));
        // 新输入沿用刚确认的版本号，不能被上一笔的正文或批注覆盖。
        dirty.current = current.current !== sent;
        publish(dirty.current ? { ...saved, text: current.current.text, notes: current.current.notes } : saved);
        setSaveError('');
        setStatus(dirty.current ? '待保存' : '已保存');
      }
      return !dirty.current;
    } catch (reason) {
      setSaveError(formatUiError(reason).message);
      setStatus('未保存');
      return false;
    }
  }

  function flush() {
    window.clearTimeout(timer.current);
    return writing.current ??= save().finally(() => { writing.current = undefined; });
  }

  async function run(action: MaterialAction | { action: 'history' } | { action: 'notes' } | { action: 'undo' } | { action: 'reload' } | { action: 'discard' }, accept?: (result: MaterialResult) => void) {
    if (composing.current || (operation.current && action.action !== 'close') || operation.current === 'close') return;
    const kind = action.action;
    const focusAtStart = focusVersion.current;
    operation.current = kind;
    setBusy(kind);
    setNotice('');
    setError('');
    try {
      if (action.action === 'reload' || action.action === 'discard') {
        window.clearTimeout(timer.current);
        await writing.current;
        if (operation.current !== kind) return;
        if (action.action === 'discard') {
          await api.materialPanel({ action: 'close' });
          return;
        }
        const result = await api.materialPanel({ action: 'read' });
        if (operation.current !== kind) return;
        publish(requireView(result));
        dirty.current = false;
        setSaveError('');
        setStatus('已重新载入');
        accept?.(result);
        return;
      }
      if (!await flush() || operation.current !== kind) {
        if (kind === 'close') await api.materialPanel({ action: 'stay' });
        return;
      }
      if ((kind === 'source' || kind === 'quote') && focusAtStart !== focusVersion.current) {
        setNotice('资料窗口已切换，请重新选择。');
        return;
      }
      const saved = current.current;
      if (action.action === 'history' || action.action === 'notes') {
        accept?.({ view: saved });
        return;
      }
      if (action.action === 'undo') {
        const entry = saved?.history.find(item => item.text !== saved.text);
        if (!saved?.editable || !entry) throw new Error('没有可撤销的修改。');
        action = { action: 'restore', version: entry.version, revision: saved.revision };
      }
      const result = await api.materialPanel('revision' in action && saved
        ? { ...action, revision: saved.revision } : action);
      if (operation.current !== kind) return;
      if (kind === 'keep' || kind === 'restore' || kind === 'undo' || (action.action === 'rewrite' && action.style === 'shorten')) {
        publish(requireView(result));
        setStatus('已保存');
      }
      accept?.(result);
      setNotice(result.notice ?? '');
    } catch (reason) {
      if (operation.current === kind) setError(formatUiError(reason).message);
    } finally {
      if (operation.current === kind) {
        operation.current = '';
        setBusy('');
      }
    }
  }

  return {
    view, layout: appearance, setLayout, composing, busy, status, error, setError, notice,
    saveError, edit, flush, run, setNotice, retry: () => setAttempt(value => value + 1),
  };
}
