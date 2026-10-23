/** Install the fetch transport used by the Pi SDK in the worker process. */
export function installPiFetch(delegate: typeof fetch): void {
  globalThis.fetch = delegate;
}
