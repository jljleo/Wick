/** Who is driving the user's foreground desktop right now; one Task at a time. */
export type DesktopMutexHolder = {
  taskId: string;
  sessionId: string;
  runId: string;
  targetApp: string;
  actionSummary: string;
};

export interface ForegroundDesktopMutex {
  acquire(holder: DesktopMutexHolder, signal: AbortSignal): Promise<void>;
  updateMetadata(sessionId: string, patch: Partial<Pick<DesktopMutexHolder, 'targetApp' | 'actionSummary'>>): void;
  release(sessionId: string): void;
  current(): DesktopMutexHolder | null;
  onChange(listener: (holder: DesktopMutexHolder | null) => void): () => void;
}

type Waiter = {
  holder: DesktopMutexHolder;
  grant: () => void;
  reject: (error: unknown) => void;
  signal: AbortSignal;
  onAbort: () => void;
};

/** FIFO lock for foreground desktop control; a waiting Run leaves the queue the moment it aborts. */
export class InMemoryForegroundDesktopMutex implements ForegroundDesktopMutex {
  #holder: DesktopMutexHolder | null = null;
  #queue: Waiter[] = [];
  #listeners = new Set<(holder: DesktopMutexHolder | null) => void>();

  current(): DesktopMutexHolder | null {
    return this.#holder ? { ...this.#holder } : null;
  }

  async acquire(holder: DesktopMutexHolder, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.#holder?.sessionId === holder.sessionId) {
      this.#assign(holder);
      return;
    }
    if (this.#holder === null) {
      this.#assign(holder);
      return;
    }
    await new Promise<void>((grant, reject) => {
      const entry: Waiter = {
        holder, grant, reject, signal,
        onAbort: () => {
          const index = this.#queue.indexOf(entry);
          if (index >= 0) this.#queue.splice(index, 1);
          reject(signal.reason ?? new Error('等待桌面操控锁时已停止。'));
        },
      };
      this.#queue.push(entry);
      signal.addEventListener('abort', entry.onAbort, { once: true });
    });
  }

  updateMetadata(sessionId: string, patch: Partial<Pick<DesktopMutexHolder, 'targetApp' | 'actionSummary'>>): void {
    if (this.#holder?.sessionId !== sessionId) return;
    this.#assign({ ...this.#holder, ...patch });
  }

  release(sessionId: string): void {
    if (this.#holder?.sessionId !== sessionId) return;
    this.#holder = null;
    while (this.#queue.length > 0) {
      const next = this.#queue.shift()!;
      next.signal.removeEventListener('abort', next.onAbort);
      if (next.signal.aborted) {
        next.reject(next.signal.reason ?? new Error('等待桌面操控锁时已停止。'));
        continue;
      }
      this.#assign(next.holder);
      next.grant();
      return;
    }
    this.#notify();
  }

  onChange(listener: (holder: DesktopMutexHolder | null) => void): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  #assign(holder: DesktopMutexHolder): void {
    this.#holder = { ...holder };
    this.#notify();
  }

  #notify(): void {
    const holder = this.current();
    for (const listener of this.#listeners) listener(holder);
  }
}
