import type { ModelStatus } from './model.ts';

export type Mode = 'idle' | 'hover' | 'pinned' | 'suppressed';
type Action = 'enter' | 'leave' | 'pin' | 'dismiss';

export function nextMode(mode: Mode, action: Action): Mode {
  switch (action) {
    case 'enter': return mode === 'idle' ? 'hover' : mode;
    case 'leave': return mode === 'pinned' ? mode : 'idle';
    case 'pin': return 'pinned';
    case 'dismiss': return 'suppressed';
  }
}

export function acceptsHit(mainFrame: boolean, args: unknown[]): boolean {
  return mainFrame && args.length === 1 && typeof args[0] === 'boolean';
}

export type Point = { x: number; y: number } | null;
export type Layout = { width: number; height: number; notch: boolean };
export type PrivacyId = 'accessibility' | 'screen' | 'microphone';
export type PrivacyRow = Readonly<{
  id: PrivacyId;
  status: 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';
}>;

export function modelAction(status: ModelStatus) {
  return { setup: '设置模型', ready: '设置', reconnect: '重新连接模型', unavailable: '重新选择模型' }[status];
}

export type GuideState = 'visible' | 'paused' | 'closed';

export interface IslandBridge {
  permissions(): Promise<readonly PrivacyRow[]>;
  openSettings(id: PrivacyId): Promise<void>;
  modelStatus(): Promise<ModelStatus>;
  openModelSettings(): Promise<boolean>;
  subscribe(events: {
    layout(value: Layout): void;
    pointer(point: Point): void;
    guide(state: GuideState): void;
    model(status: ModelStatus): void;
    dismiss(): void;
    escapeUnavailable(value: boolean): void;
  }): void;
  release(): void;
  hit(value: boolean): void;
}
