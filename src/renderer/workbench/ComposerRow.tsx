import type { ReactNode } from 'react';
import { Plus } from 'reicon-react';
import type { BrowserTarget, VoiceTarget } from '../../electron/contract.ts';
import { ComposerCharacterCount, ComposerSendButton } from '../components/ai-elements/prompt-input.tsx';
import { FileContextErrors } from '../components/FileContextBar.tsx';
import { ImageContextBar, useDraftImageContext } from '../components/ImageContextBar.tsx';
import { VoiceInputButton } from '../components/VoiceInputButton.tsx';
import { Button } from '../components/ui/button.tsx';
import { useAppStore, type ScreenInputScope } from '../store/app-store.ts';

export function ComposerRow({
  scope, text, target, browserTarget, disabled, sendLabel, secondary, limit = 20000, controls, children,
}: {
  scope: ScreenInputScope;
  text: string;
  target: VoiceTarget;
  browserTarget?: BrowserTarget;
  disabled: boolean;
  sendLabel?: string;
  secondary: boolean;
  limit?: number;
  controls?: ReactNode;
  children: ReactNode;
}) {
  const files = useAppStore(state => state.fileContexts[scope]);
  const images = useDraftImageContext(scope);
  const pickLocalFiles = useAppStore(state => state.pickLocalFiles);
  const phase = useAppStore(state => state.voiceState?.phase);
  const voiceActive = phase === 'starting' || phase === 'listening' || phase === 'transcribing' || phase === 'speaking';
  const hasAttachments = Boolean(images?.stagedImages.length || files?.items.length);
  const preparing = Boolean(images?.busy || files?.busy);
  const hasContent = hasAttachments || !!text.trim();
  return <>
    {(hasAttachments || images?.error) && <ImageContextBar scope={scope} chipsOnly />}
    <FileContextErrors scope={scope} />
    <div className="flex min-w-0 items-center gap-1">
      <Button type="button" variant="ghost" size="icon" aria-label="添加文件" title="添加文件"
        className="shrink-0 rounded-full" disabled={disabled || preparing}
        onClick={event => {
          event.currentTarget.form?.querySelector('textarea')?.focus({ preventScroll: true });
          void pickLocalFiles(scope, 'file', target.kind === 'task' ? target.taskId : undefined);
        }}>
        <Plus size={18} strokeWidth={1.5} aria-hidden="true" />
      </Button>
      {children}
      <ComposerCharacterCount length={text.length} limit={limit} />
      {controls || <>
        {(!hasAttachments || voiceActive) && (
          <VoiceInputButton target={target} browserTarget={browserTarget} disabled={(disabled || preparing) && !voiceActive}
            className="h-8 w-8 shrink-0 rounded-full border-transparent bg-transparent p-0 shadow-none [&>svg]:size-[18px] [&>span]:sr-only" />
        )}
        {hasContent && <ComposerSendButton label={sendLabel} variant={secondary ? 'secondary' : 'primary'} disabled={disabled || preparing} />}
      </>}
    </div>
  </>;
}
