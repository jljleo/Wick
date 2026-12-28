import { z } from 'zod';
import type { Failure } from '../core/model.ts';

const identity = z.object({ type: z.string().nullish(), code: z.string().nullish() });
const envelope = identity.extend({ error: identity.optional() });

async function errorIdentity(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  let stopped = false;
  const stop = () => {
    stopped = true;
    void reader.cancel().catch(() => {});
  };
  const timer = setTimeout(stop, 500);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const bytes = new Uint8Array(8192);
    let size = 0;
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (stopped) return;
      if (done) {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size));
        const parsed = envelope.parse(JSON.parse(text));
        return parsed.error ?? parsed;
      }
      if (!value.byteLength || size + value.byteLength > bytes.length) return;
      bytes.set(value, size);
      size += value.byteLength;
    }
  } catch {
    return;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    if (!stopped) stop();
  }
}

function classify(status: number, error?: z.infer<typeof identity>): Failure | undefined {
  const codes = [error?.type, error?.code];
  if (status === 400) return codes.includes('MissingSessionID') ? 'missing-session' : 'bad-request';
  if (status === 404) return 'model-not-found';
  if (status >= 500) return 'service-error';
  if (status === 429) {
    if (codes.includes('insufficient_quota')) return 'quota';
    if (codes.includes('rate_limit_exceeded') || codes.includes('rate_limit_error')) return 'rate-limit';
  }
}

export async function modelHttpError(response: Response, signal: AbortSignal) {
  const { status, body } = response;
  const inspect = body && (status === 400 || status === 429);
  const detail = inspect ? await errorIdentity(body, signal) : undefined;
  // Pi must not read the body a second time, including when the diagnostic was cut short.
  return { response: inspect ? new Response(null, response) : response, code: classify(status, detail) };
}
