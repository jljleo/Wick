import type { BrowserPeer, BrowserPeerFrame } from './browser-peer.ts';

export const MAX_LIVE_FRAME_BYTES = 2 * 1024 * 1024;
export const DEFAULT_LIVE_VIEW_MIN_INTERVAL_MS = 125;

export type LiveViewStatus = 'live' | 'frozen' | 'idle';

export interface LiveViewFrame {
  taskId: string;
  browserId: string;
  tabId: number;
  data: string;
  width: number;
  height: number;
  viewport: {
    width: number;
    height: number;
    offsetTop: number;
    scale: number;
  };
  at: number;
}

export interface LiveViewSubscriptionResult {
  status: LiveViewStatus;
  browserId?: string;
  tabId?: number;
  lastFrame?: LiveViewFrame;
}

export type LiveViewEvent =
  | ({ kind: 'frame' } & LiveViewFrame)
  | {
    kind: 'state';
    taskId: string;
    status: LiveViewStatus;
    browserId?: string;
    tabId?: number;
  };

export interface LiveViewSink {
  id: number;
  isDestroyed(): boolean;
  send(event: LiveViewEvent): void;
  onceDestroyed?(listener: () => void): void;
}

export interface LiveViewPeerSource {
  activeBrowserPeer(taskId: string): BrowserPeer | undefined;
  onBrowserPeerChange(
    listener: (event: { taskId: string; peer: BrowserPeer | null; deleted?: boolean }) => void,
  ): () => void;
}

interface TargetRef {
  browserId: string;
  tabId: number;
}

interface PendingFrame {
  peer: BrowserPeer;
  frame: LiveViewFrame;
}

interface TaskChannel {
  taskId: string;
  peer: BrowserPeer | null;
  unsubscribePeer: (() => void) | null;
  subscribers: Set<number>;
  lastFrame: LiveViewFrame | undefined;
  pendingFrame: PendingFrame | undefined;
  flushTimer: ReturnType<typeof setTimeout> | undefined;
  lastSentAt: number;
  status: LiveViewStatus;
  target: TargetRef | undefined;
}

interface SinkEntry {
  sink: LiveViewSink;
  tasks: Set<string>;
  listened: boolean;
}

function sameTarget(a: TargetRef | undefined, b: TargetRef | undefined): boolean {
  return a?.browserId === b?.browserId && a?.tabId === b?.tabId;
}

function frameTarget(frame: LiveViewFrame): TargetRef {
  return { browserId: frame.browserId, tabId: frame.tabId };
}

/** Coordinates per-task screencast subscriptions, throttling, and frozen-frame caching. */
export class LiveViewHub {
  private readonly tasks = new Map<string, TaskChannel>();
  private readonly sinks = new Map<number, SinkEntry>();
  private readonly source: LiveViewPeerSource;
  private readonly minIntervalMs: number;
  private readonly maxFrameBytes: number;
  private readonly now: () => number;
  private readonly unsubscribeSource: () => void;
  private closed = false;

  constructor(
    source: LiveViewPeerSource,
    options?: { minIntervalMs?: number; maxFrameBytes?: number; now?: () => number },
  ) {
    this.source = source;
    this.minIntervalMs = Math.max(0, options?.minIntervalMs ?? DEFAULT_LIVE_VIEW_MIN_INTERVAL_MS);
    this.maxFrameBytes = Math.max(1, options?.maxFrameBytes ?? MAX_LIVE_FRAME_BYTES);
    this.now = options?.now ?? (() => Date.now());
    this.unsubscribeSource = source.onBrowserPeerChange(event => this.handlePeerChange(event));
  }

  subscribe(taskId: string, sink: LiveViewSink): LiveViewSubscriptionResult {
    if (this.closed || sink.isDestroyed()) return { status: 'idle' };

    let sinkEntry = this.sinks.get(sink.id);
    if (!sinkEntry) {
      sinkEntry = { sink, tasks: new Set(), listened: false };
      this.sinks.set(sink.id, sinkEntry);
    } else {
      sinkEntry.sink = sink;
    }
    if (!sinkEntry.listened) {
      sinkEntry.listened = true;
      sink.onceDestroyed?.(() => this.removeSink(sink.id));
      if (sink.isDestroyed()) {
        this.removeSink(sink.id);
        return { status: 'idle' };
      }
    }

    const channel = this.channelFor(taskId);
    const existingSubscribers = [...channel.subscribers].filter(id => id !== sink.id);
    channel.subscribers.add(sink.id);
    sinkEntry.tasks.add(taskId);

    if (!channel.peer) {
      channel.peer = this.source.activeBrowserPeer(taskId) ?? null;
    }
    if (channel.peer && !channel.unsubscribePeer) {
      const peer = channel.peer;
      channel.unsubscribePeer = peer.onFrame?.(frame => this.handleFrame(taskId, peer, frame)) ?? null;
    }

    const { status, target } = this.resolveState(channel);
    const stateChanged = channel.status !== status || !sameTarget(channel.target, target);
    channel.status = status;
    channel.target = target;
    if (stateChanged && existingSubscribers.length > 0) {
      this.broadcast(existingSubscribers, {
        kind: 'state',
        taskId,
        status,
        ...(target ?? {}),
      });
    }

    return {
      status,
      ...(target ?? {}),
      ...(channel.lastFrame ? { lastFrame: channel.lastFrame } : {}),
    };
  }

  unsubscribe(taskId: string, sinkId: number): void {
    const channel = this.tasks.get(taskId);
    if (channel) {
      channel.subscribers.delete(sinkId);
      if (channel.subscribers.size === 0) {
        this.clearPending(channel);
        channel.unsubscribePeer?.();
        channel.unsubscribePeer = null;
        if (!channel.lastFrame && !channel.peer) {
          this.tasks.delete(taskId);
        }
      }
    }
    const sinkEntry = this.sinks.get(sinkId);
    if (sinkEntry) {
      sinkEntry.tasks.delete(taskId);
      if (sinkEntry.tasks.size === 0) {
        this.sinks.delete(sinkId);
      }
    }
  }

  removeSink(sinkId: number): void {
    const sinkEntry = this.sinks.get(sinkId);
    if (!sinkEntry) return;
    for (const taskId of [...sinkEntry.tasks]) {
      this.unsubscribe(taskId, sinkId);
    }
    this.sinks.delete(sinkId);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribeSource();
    for (const channel of this.tasks.values()) {
      this.clearPending(channel);
      channel.unsubscribePeer?.();
      channel.unsubscribePeer = null;
      channel.peer = null;
      channel.subscribers.clear();
    }
    this.tasks.clear();
    this.sinks.clear();
  }

  private channelFor(taskId: string): TaskChannel {
    let channel = this.tasks.get(taskId);
    if (!channel) {
      channel = {
        taskId,
        peer: null,
        unsubscribePeer: null,
        subscribers: new Set(),
        lastFrame: undefined,
        pendingFrame: undefined,
        flushTimer: undefined,
        lastSentAt: 0,
        status: 'idle',
        target: undefined,
      };
      this.tasks.set(taskId, channel);
    }
    return channel;
  }

  private clearPending(channel: TaskChannel): void {
    if (channel.flushTimer) {
      clearTimeout(channel.flushTimer);
      channel.flushTimer = undefined;
    }
    channel.pendingFrame = undefined;
  }

  private resolveState(channel: TaskChannel): { status: LiveViewStatus; target?: TargetRef } {
    const peerTarget = channel.peer?.currentTarget?.();
    const lastTarget = channel.lastFrame ? frameTarget(channel.lastFrame) : undefined;
    if (peerTarget && (!lastTarget || sameTarget(lastTarget, peerTarget))) {
      return { status: 'live', target: peerTarget };
    }
    if (lastTarget) {
      return { status: 'frozen', target: lastTarget };
    }
    return { status: 'idle' };
  }

  private deliverFrame(channel: TaskChannel, frame: LiveViewFrame, now: number): void {
    const target = frameTarget(frame);
    channel.lastFrame = frame;
    channel.lastSentAt = now;
    if (channel.status !== 'live' || !sameTarget(channel.target, target)) {
      channel.status = 'live';
      channel.target = target;
      this.broadcast(channel.subscribers, {
        kind: 'state',
        taskId: channel.taskId,
        status: 'live',
        ...target,
      });
    }
    this.broadcast(channel.subscribers, { kind: 'frame', ...frame });
  }

  private flushPending(taskId: string): void {
    const channel = this.tasks.get(taskId);
    if (!channel) return;
    channel.flushTimer = undefined;
    const pending = channel.pendingFrame;
    channel.pendingFrame = undefined;
    if (this.closed || !pending || channel.peer !== pending.peer || channel.subscribers.size === 0) return;
    const peerTarget = channel.peer.currentTarget?.();
    const frameRef = frameTarget(pending.frame);
    if (peerTarget && !sameTarget(peerTarget, frameRef)) {
      if (!channel.lastFrame || sameTarget(frameTarget(channel.lastFrame), frameRef)) {
        channel.lastFrame = pending.frame;
      }
      return;
    }
    this.deliverFrame(channel, pending.frame, this.now());
  }

  private handlePeerChange(event: { taskId: string; peer: BrowserPeer | null; deleted?: boolean }): void {
    if (this.closed) return;
    const { taskId, peer, deleted } = event;
    const channel = this.tasks.get(taskId);

    if (deleted) {
      if (!channel) return;
      const subscribers = [...channel.subscribers];
      this.clearPending(channel);
      channel.unsubscribePeer?.();
      channel.unsubscribePeer = null;
      channel.peer = null;
      channel.lastFrame = undefined;
      channel.target = undefined;
      channel.status = 'idle';
      this.tasks.delete(taskId);
      this.broadcast(subscribers, { kind: 'state', taskId, status: 'idle' });
      for (const sinkId of subscribers) {
        const entry = this.sinks.get(sinkId);
        if (!entry) continue;
        entry.tasks.delete(taskId);
        if (entry.tasks.size === 0) this.sinks.delete(sinkId);
      }
      return;
    }

    if (peer) {
      const targetChannel = channel ?? this.channelFor(taskId);
      if (targetChannel.peer !== peer) {
        this.clearPending(targetChannel);
        targetChannel.unsubscribePeer?.();
        targetChannel.unsubscribePeer = null;
        targetChannel.peer = peer;
      }
      if (targetChannel.subscribers.size > 0 && !targetChannel.unsubscribePeer) {
        targetChannel.unsubscribePeer = peer.onFrame?.(frame => this.handleFrame(taskId, peer, frame)) ?? null;
      }
      const { status: nextStatus, target: nextTarget } = this.resolveState(targetChannel);
      if (targetChannel.status !== nextStatus || !sameTarget(targetChannel.target, nextTarget)) {
        targetChannel.status = nextStatus;
        targetChannel.target = nextTarget;
        this.broadcast(targetChannel.subscribers, {
          kind: 'state',
          taskId,
          status: nextStatus,
          ...(nextTarget ?? {}),
        });
      }
      return;
    }

    if (!channel) return;
    const endingPeer = channel.peer;
    const pending = channel.pendingFrame;
    this.clearPending(channel);
    channel.unsubscribePeer?.();
    channel.unsubscribePeer = null;
    channel.peer = null;
    if (pending && endingPeer && pending.peer === endingPeer && channel.subscribers.size > 0) {
      const target = frameTarget(pending.frame);
      channel.lastFrame = pending.frame;
      channel.lastSentAt = this.now();
      if (channel.status !== 'live' || !sameTarget(channel.target, target)) {
        channel.status = 'live';
        channel.target = target;
        this.broadcast(channel.subscribers, {
          kind: 'state',
          taskId,
          status: 'live',
          ...target,
        });
      }
      this.broadcast(channel.subscribers, { kind: 'frame', ...pending.frame });
    }
    const { status: nextStatus, target: nextTarget } = this.resolveState(channel);
    if (channel.status !== nextStatus || !sameTarget(channel.target, nextTarget)) {
      channel.status = nextStatus;
      channel.target = nextTarget;
      this.broadcast(channel.subscribers, {
        kind: 'state',
        taskId,
        status: nextStatus,
        ...(nextTarget ?? {}),
      });
    }
    if (channel.subscribers.size === 0 && !channel.lastFrame) {
      this.tasks.delete(taskId);
    }
  }

  private handleFrame(taskId: string, sourcePeer: BrowserPeer, raw: BrowserPeerFrame): void {
    if (this.closed) return;
    const channel = this.tasks.get(taskId);
    if (!channel || channel.peer !== sourcePeer || channel.subscribers.size === 0) return;

    if (!raw.data || !Number.isFinite(raw.width) || !Number.isFinite(raw.height) || raw.width <= 0 || raw.height <= 0) {
      return;
    }
    if (!Number.isFinite(raw.at) || !Number.isFinite(raw.viewport.width) || !Number.isFinite(raw.viewport.height)
      || !Number.isFinite(raw.viewport.offsetTop) || !Number.isFinite(raw.viewport.scale)) {
      return;
    }
    if (raw.data.length > Math.ceil(this.maxFrameBytes * 4 / 3) + 4) return;
    const decodedBytes = Buffer.byteLength(raw.data, 'base64');
    if (decodedBytes <= 0 || decodedBytes > this.maxFrameBytes) return;

    const header = Buffer.from(raw.data.trimStart().slice(0, 8), 'base64');
    if (header.length < 3 || header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff) return;

    const frame: LiveViewFrame = {
      taskId,
      browserId: raw.browserId,
      tabId: raw.tabId,
      data: raw.data,
      width: raw.width,
      height: raw.height,
      viewport: { ...raw.viewport },
      at: raw.at,
    };
    const now = this.now();
    const target = frameTarget(frame);
    const targetChanged = !sameTarget(channel.target, target);
    const elapsed = channel.lastSentAt > 0 ? now - channel.lastSentAt : this.minIntervalMs;
    if (!targetChanged && this.minIntervalMs > 0 && channel.lastSentAt > 0 && elapsed < this.minIntervalMs) {
      channel.pendingFrame = { peer: sourcePeer, frame };
      if (!channel.flushTimer) {
        const delay = Math.min(this.minIntervalMs, Math.max(1, this.minIntervalMs - elapsed));
        channel.flushTimer = setTimeout(() => this.flushPending(taskId), delay);
        channel.flushTimer.unref?.();
      }
      return;
    }

    this.clearPending(channel);
    this.deliverFrame(channel, frame, now);
  }

  private broadcast(subscriberIds: Iterable<number>, event: LiveViewEvent): void {
    for (const sinkId of [...subscriberIds]) {
      const entry = this.sinks.get(sinkId);
      if (!entry) continue;
      if (entry.sink.isDestroyed()) {
        this.removeSink(sinkId);
        continue;
      }
      try {
        entry.sink.send(event);
      } catch {
        /* Keep delivering live view events to remaining subscribers. */
      }
    }
  }
}
