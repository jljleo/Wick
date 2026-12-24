import type { KeyboardEvent } from 'react';
import type { TaskDetail, TaskSummary } from '../../storage/workspace-contract.ts';

export function latestAnswer(task: TaskSummary | null | undefined, detail: TaskDetail | undefined) {
  if (!task || detail?.task.id !== task.id) return;
  const run = task.latestRun;
  return detail.messages.findLast(message => message.role === 'assistant'
    && (!run || (message.runId === run.id && message.sessionId === run.agentId)));
}

export function splitSuggestions(text: string) {
  const original = { body: text, suggestions: [] as string[] };
  const content = text.trimEnd().replace(/\r\n/g, '\n');
  const heading = '\n### 后续建议\n';
  const at = content.lastIndexOf(heading);
  if (at < 1) return original;
  const body = content.slice(0, at).trimEnd();
  const lines = content.slice(at + heading.length).split('\n');
  if (!body || /\x60{3}|~{3}/.test(body) || lines.length > 2
    || !lines.every(line => /^- [\p{L}\p{N}「“][\p{L}\p{N} ，、。？！“”「」?·./_-]{0,27}$/u.test(line))) return original;
  const suggestions = lines.map(line => line.slice(2).trim());
  return new Set(suggestions).size === suggestions.length ? { body, suggestions } : original;
}

export function acceptReplyTab(
  event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  candidate: string | undefined,
  onChoose: (text: string) => void,
) {
  if (!candidate || event.key !== 'Tab' || event.defaultPrevented || event.repeat
    || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey
    || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.currentTarget.value) return;
  event.preventDefault();
  onChoose(candidate);
}

export function FollowUpSuggestions({ items, onChoose }: { items: string[]; onChoose: (text: string) => void }) {
  if (!items.length) return null;
  return (
    <div className="follow-up-suggestions" role="group" aria-label="建议追问">
      {items.map((text, index) => (
        <button key={text} type="button" onClick={() => onChoose(text)}
          title={index === 0 ? '按 Tab 填入首条建议' : undefined}>
          {text}
          {index === 0 && <kbd className="reply-tab-key ml-2" aria-hidden="true">Tab</kbd>}
        </button>
      ))}
    </div>
  );
}
