import { Check, ChevronDown, Folder } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WorkspaceProject } from '../../../workspace-contract.ts';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover.tsx';
import { useShell } from '../../stores/shell.ts';

export function ProjectPicker({ projects, selectedId, onSelect, disabled }: {
  projects: WorkspaceProject[];
  selectedId: string;
  onSelect: (id: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const page = useShell(state => state.page);
  const options = [{ id: '', name: '全部项目', path: '跨项目活跃状态与任务档案' }, ...projects];
  const selected = options.find(option => option.id === selectedId) ?? options[0]!;
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => setOpen(false), [page]);

  function choose(id: string) {
    onSelect(id);
    setOpen(false);
    requestAnimationFrame(() => document.getElementById('project-trigger')?.focus());
  }

  function move(from: number, delta: number) {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('[role=option]') ?? [])];
    const index = Math.max(0, Math.min(buttons.length - 1, from + delta));
    buttons[index]?.focus();
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button id="project-trigger" className="project-trigger" type="button" aria-haspopup="listbox" aria-expanded={open} aria-controls="project-menu" aria-label={`选择项目：${selected.name}`} disabled={disabled} title={selected.path} onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
          event.preventDefault();
          setOpen(true);
          requestAnimationFrame(() => {
            const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])];
            const target = event.key === 'ArrowUp' ? buttons.at(-1) : buttons.find(button => button.getAttribute('aria-selected') === 'true') ?? buttons[0];
            target?.focus();
          });
        }}>
          <Folder className="project-trigger-icon" aria-hidden="true"/><span id="project-trigger-value">{selected.name}</span><ChevronDown className="project-trigger-chevron" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent id="project-menu" ref={list} className="project-menu" role="listbox" aria-label="选择项目" sideOffset={6} align="start" forceMount hidden={!open} onKeyDown={event => {
          const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('[role=option]') ?? [])];
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault(); move(current, event.key === 'ArrowDown' ? 1 : -1);
          }
          if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault(); buttons[event.key === 'Home' ? 0 : buttons.length - 1]?.focus();
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            setOpen(false);
            requestAnimationFrame(() => document.getElementById('project-trigger')?.focus());
          }
          if (event.key === 'Tab') setOpen(false);
        }}>
          {options.map(option => (
            <button key={option.id || 'all'} type="button" role="option" tabIndex={-1} aria-selected={selected.id === option.id} data-project-option={option.id} onClick={() => choose(option.id)}>
              <span className="project-option-icon"><Folder aria-hidden="true" /></span>
              <span className="project-option-copy"><strong>{option.name}</strong><small>{option.path}</small></span>
              <span className="project-option-check">{selected.id === option.id ? <Check aria-hidden="true" /> : null}</span>
            </button>
          ))}
      </PopoverContent>
    </Popover>
  );
}
