import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';

export type PathLockMode = 'read' | 'write';
export type PathLockRequest = { path: string; mode: PathLockMode };

export interface PathLockManager {
  acquire<T>(
    requests: readonly PathLockRequest[],
    fn: () => Promise<T>,
    options?: { signal?: AbortSignal },
  ): Promise<T>;
}

type NormalizedItem = { path: string; mode: PathLockMode };
type GrantEntry = { items: NormalizedItem[] };
type WaiterEntry = {
  items: NormalizedItem[];
  grant: () => void;
  abort: () => void;
  signal?: AbortSignal;
};

function stripTrailingSep(path: string): string {
  if (path.length <= 1) return path;
  let end = path.length;
  while (end > 1 && path[end - 1] === sep) end -= 1;
  return end === path.length ? path : path.slice(0, end);
}

/** Strict segment-boundary ancestor/descendant overlap check (`/tmp/foo` vs `/tmp/foobar` is false). */
export function pathsOverlap(a: string, b: string): boolean {
  const left = stripTrailingSep(a);
  const right = stripTrailingSep(b);
  if (left === right) return true;
  if (left === sep || right === sep) return true;
  return left.startsWith(`${right}${sep}`) || right.startsWith(`${left}${sep}`);
}

/**
 * Resolves `rawPath` to its canonical path by realpath-expanding the nearest existing ancestor
 * and re-attaching any non-existent tail segments.
 */
export async function canonicalizeLockPath(rawPath: string): Promise<string> {
  const normalized = resolve(rawPath);
  let current = normalized;
  const missing: string[] = [];
  let info = await lstat(current).catch(() => null);
  while (!info) {
    const parent = dirname(current);
    if (parent === current) break;
    missing.unshift(basename(current));
    current = parent;
    info = await lstat(current).catch(() => null);
  }
  if (!info) return stripTrailingSep(normalized);

  let realBase: string;
  try {
    realBase = await realpath(current);
  } catch {
    realBase = current;
  }
  const candidate = missing.length ? join(realBase, ...missing) : realBase;
  try {
    return stripTrailingSep(await realpath(candidate));
  } catch {
    return stripTrailingSep(candidate);
  }
}

function itemsConflict(left: readonly NormalizedItem[], right: readonly NormalizedItem[]): boolean {
  for (const a of left) {
    for (const b of right) {
      if ((a.mode === 'write' || b.mode === 'write') && pathsOverlap(a.path, b.path)) {
        return true;
      }
    }
  }
  return false;
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

/**
 * Fair FIFO path-prefix read/write lock manager:
 * - Overlapping reads share; writes exclude any overlapping read or write (exact, ancestor, descendant).
 * - Multi-path acquisitions deduplicate (upgrading read+write to write), sort lexicographically,
 *   and acquire atomically so opposite moves (`A->B` and `B->A`) can never deadlock.
 * - Waiting writers block subsequent overlapping readers (no writer starvation) while unrelated
 *   paths proceed immediately.
 * - Waiting acquisitions honor `AbortSignal`, removing themselves immediately and draining behind them.
 */
export class PathPrefixLockManager implements PathLockManager {
  readonly #active = new Set<GrantEntry>();
  readonly #waiters: WaiterEntry[] = [];

  async acquire<T>(
    requests: readonly PathLockRequest[],
    fn: () => Promise<T>,
    options?: { signal?: AbortSignal },
  ): Promise<T> {
    const signal = options?.signal;
    signal?.throwIfAborted();
    if (!requests.length) return fn();

    const canonicalized = await Promise.all(
      requests.map(async request => ({
        path: await canonicalizeLockPath(request.path),
        mode: request.mode,
      })),
    );
    signal?.throwIfAborted();

    const merged = new Map<string, PathLockMode>();
    for (const item of canonicalized) {
      const existing = merged.get(item.path);
      if (existing === 'write' || item.mode === 'write') merged.set(item.path, 'write');
      else merged.set(item.path, 'read');
    }
    const items: NormalizedItem[] = [...merged.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([path, mode]) => ({ path, mode }));

    const entry = await this.#acquireItems(items, signal);
    try {
      signal?.throwIfAborted();
      return await fn();
    } finally {
      this.#active.delete(entry);
      this.#drain();
    }
  }

  #canGrantImmediately(items: readonly NormalizedItem[]): boolean {
    for (const active of this.#active) {
      if (itemsConflict(items, active.items)) return false;
    }
    for (const waiter of this.#waiters) {
      if (itemsConflict(items, waiter.items)) return false;
    }
    return true;
  }

  #acquireItems(items: NormalizedItem[], signal?: AbortSignal): Promise<GrantEntry> {
    if (this.#canGrantImmediately(items)) {
      const entry: GrantEntry = { items };
      this.#active.add(entry);
      return Promise.resolve(entry);
    }

    return new Promise<GrantEntry>((resolveGrant, rejectGrant) => {
      const waiter: WaiterEntry = {
        items,
        signal,
        grant: () => {
          if (signal) signal.removeEventListener('abort', onAbort);
          const entry: GrantEntry = { items };
          this.#active.add(entry);
          resolveGrant(entry);
        },
        abort: () => {
          if (signal) signal.removeEventListener('abort', onAbort);
          rejectGrant(signal ? abortReason(signal) : new Error('Aborted'));
        },
      };
      const onAbort = () => {
        const index = this.#waiters.indexOf(waiter);
        if (index !== -1) {
          this.#waiters.splice(index, 1);
          waiter.abort();
          this.#drain();
        }
      };
      if (signal) {
        if (signal.aborted) {
          rejectGrant(abortReason(signal));
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.#waiters.push(waiter);
    });
  }

  #drain(): void {
    const blocked: WaiterEntry[] = [];
    let index = 0;
    while (index < this.#waiters.length) {
      const waiter = this.#waiters[index]!;
      let conflicted = false;
      for (const active of this.#active) {
        if (itemsConflict(waiter.items, active.items)) {
          conflicted = true;
          break;
        }
      }
      if (!conflicted) {
        for (const earlier of blocked) {
          if (itemsConflict(waiter.items, earlier.items)) {
            conflicted = true;
            break;
          }
        }
      }
      if (conflicted) {
        blocked.push(waiter);
        index += 1;
      } else {
        this.#waiters.splice(index, 1);
        waiter.grant();
      }
    }
  }
}
