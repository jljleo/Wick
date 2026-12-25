export type Mode = 'idle' | 'hover' | 'pinned' | 'suppressed';
type Action = 'enter' | 'leave' | 'pin' | 'dismiss';

export function nextMode(mode: Mode, action: Action): Mode {
  switch (action) {
    case 'enter': return mode === 'idle' ? 'hover' : mode;
    case 'leave': return mode === 'pinned' ? mode : 'idle';
    case 'pin': return 'pinned';
    case 'dismiss': return mode === 'idle' ? mode : 'suppressed';
  }
}

export function acceptsHit(mainFrame: boolean, args: unknown[]): boolean {
  return mainFrame && args.length === 1 && typeof args[0] === 'boolean';
}

export type Point = { x: number; y: number } | null;
export type Layout = { width: number; height: number; notch: boolean };
export interface IslandBridge {
  subscribe(layout: (value: Layout) => void, pointer: (point: Point) => void): void;
  release(): void;
  hit(value: boolean): void;
}
