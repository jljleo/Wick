import { useState } from 'react';
import { Plus, X } from 'reicon-react';
import type { CognitionActionCommand, CognitionInspectionSnapshot } from '../../electron/contract.ts';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '../components/ui/alert-dialog.tsx';
import { Button } from '../components/ui/button.tsx';
import { Textarea } from '../components/ui/input.tsx';
import { Switch } from '../components/ui/switch.tsx';
import { useAppStore } from '../store/app-store.ts';

type Preference = CognitionInspectionSnapshot['preferences'][number];

export function CognitionPanel() {
  const snapshot = useAppStore(state => state.cognitionSnapshot);
  const settings = useAppStore(state => state.cognitionSettings);
  const error = useAppStore(state => state.cognitionError);
  const notice = useAppStore(state => state.cognitionNotice);
  const apply = useAppStore(state => state.applyCognitionAction);
  const updateSettings = useAppStore(state => state.updateCognitionSettings);
  const clearFeedback = useAppStore(state => state.clearCognitionFeedback);
  const refresh = useAppStore(state => state.refreshCognition);
  const close = useAppStore(state => state.closeCognition);
  const [draft, setDraft] = useState<{ original?: Preference; content: string } | null>(null);
  const [target, setTarget] = useState<Preference | null>(null);
  const [busy, setBusy] = useState(false);
  const disabled = busy || !settings?.enabled;

  const save = async (command: CognitionActionCommand) => {
    setBusy(true);
    try {
      const result = await apply(command);
      if (result.ok || result.code === 'version_conflict' || result.code === 'not_found') setDraft(null);
    } catch {
      // 错误由 store 展示，保留草稿供用户重试。
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="cognition-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-[var(--bg-app)]"
      aria-labelledby="preferences-title">
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 py-8 text-[14px] text-[var(--text-primary)]">
        <header className="flex items-center justify-between">
          <h1 id="preferences-title" className="m-0 text-[20px] font-semibold">个人偏好</h1>
          <Button variant="ghost" size="icon" aria-label="关闭个人偏好" onClick={close}>
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </Button>
        </header>

        {(error || notice) && (
          <div role={error ? 'alert' : 'status'} className="flex items-center justify-between gap-3">
            <span className={error ? 'text-[var(--status-red)]' : 'text-[var(--text-secondary)]'}>
              {error || notice}
            </span>
            {error ? <Button size="sm" onClick={() => void refresh()}>重新加载</Button>
              : <Button size="sm" variant="ghost" onClick={clearFeedback}>知道了</Button>}
          </div>
        )}
        {(!settings || !snapshot) && !error && <p role="status">正在加载个人偏好…</p>}
        {settings && snapshot && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-3">
                <Switch checked={settings.enabled} disabled={busy} ariaLabel="启用个人偏好"
                  onCheckedChange={enabled => {
                    setBusy(true);
                    void updateSettings({ enabled }).catch(() => {}).finally(() => setBusy(false));
                  }} />
                在所有对话和任务中使用
              </label>
              <Button variant="primary" disabled={disabled || !!draft}
                onClick={() => { clearFeedback(); setDraft({ content: '' }); }}>
                <Plus size={18} strokeWidth={1.5} aria-hidden="true" />新增偏好
              </Button>
            </div>

            {draft && (
              <form className="flex flex-col gap-3" onSubmit={event => {
                event.preventDefault();
                const content = draft.content.trim();
                if (!content || disabled) return;
                void save(draft.original
                  ? { action: 'correct', id: draft.original.id, expectedVersion: draft.original.version, content }
                  : { action: 'remember', scope: 'global', content });
              }}>
                <Textarea aria-label="偏好内容" autoFocus maxLength={300} value={draft.content}
                  placeholder="例如，回复时先给结论" className="h-24 resize-y py-2" disabled={disabled}
                  onChange={event => setDraft({ ...draft, content: event.target.value })} />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" disabled={busy} onClick={() => { clearFeedback(); setDraft(null); }}>取消</Button>
                  <Button type="submit" variant="primary" disabled={disabled || !draft.content.trim()}>保存</Button>
                </div>
              </form>
            )}

            {!draft && !snapshot.preferences.length && (
              <p className="m-0 py-8 text-center text-[var(--text-secondary)]">还没有个人偏好。</p>
            )}
            {snapshot.preferences.map(item => (
              <article key={item.id} className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-48">
                  {item.condition && <span className="text-[var(--text-secondary)]">[{item.condition}]</span>}
                  <p className="m-0 leading-7 whitespace-pre-wrap [overflow-wrap:anywhere]">{item.content}</p>
                  {item.evidenceRefs.length > 0 && (
                    <details className="cognition-evidence text-[12px] text-[var(--text-muted)]">
                      <summary className="cursor-pointer">出处</summary>
                      <ul className="mt-1 mb-0 list-disc pl-4">
                        {item.evidenceRefs.map(ref => <li key={ref} className="break-all">{ref}</li>)}
                      </ul>
                    </details>
                  )}
                </div>
                <div className="ml-auto flex gap-1">
                  <Button variant="ghost" size="sm" aria-label={`编辑 ${item.content}`} disabled={disabled || !!draft}
                    onClick={() => { clearFeedback(); setDraft({ original: item, content: item.content }); }}>编辑</Button>
                  <Button variant="ghost" size="sm" aria-label={`忘记 ${item.content}`} disabled={disabled || !!draft}
                    onClick={() => setTarget(item)}>忘记</Button>
                </div>
              </article>
            ))}
          </>
        )}
      </div>
      <AlertDialog open={target !== null} onOpenChange={open => { if (!open) setTarget(null); }}>
        <AlertDialogContent overlayClassName="workbench-overlay" className="workbench-dialog max-w-[420px]">
          <AlertDialogHeader>
            <AlertDialogTitle>忘记这条偏好？</AlertDialogTitle>
            <AlertDialogDescription className="[overflow-wrap:anywhere]">
              Wick 将停止使用「{target?.content}」。原始对话记录仍会保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="dialog-actions">
            <AlertDialogCancel asChild><Button>取消</Button></AlertDialogCancel>
            <Button variant="danger" disabled={disabled} onClick={() => {
              if (!target) return;
              void save({ action: 'retract', id: target.id, expectedVersion: target.version,
                topicSummary: target.condition || target.content.slice(0, 60) });
              setTarget(null);
            }}>确认忘记</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
