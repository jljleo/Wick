import { chmodSync } from 'node:fs';
import pino from 'pino';

export type LogFields = Record<string, unknown>;

export interface StructuredLogger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  child(fields: LogFields): StructuredLogger;
  flush(): Promise<void>;
}

type LoggerOptions = {
  service: string;
  destination?: string | NodeJS.WritableStream;
  level?: string;
};

// Fields that may carry credentials, user text or filesystem paths at any nesting depth.
const sensitive = /^(?:api[-_]?key|token|access[-_]?token|refresh[-_]?token|secret|password|authorization|cookie|text|answer|prompt|value|path|url|message)$/i;
const censor = '[REDACTED]';
const maxDepth = 8;

function sanitize(key: string, value: unknown, depth: number): unknown {
  if (sensitive.test(key)) return censor;
  if (value instanceof Error) {
    // The stack embeds the message, so scrub it before the whole row is written.
    const stack = value.stack ?? '';
    return {
      type: value.name,
      message: value.message ? censor : '',
      stack: value.message ? stack.split(value.message).join(censor) : stack,
    };
  }
  if (Array.isArray(value)) {
    return depth >= maxDepth ? censor : value.map(item => sanitize('', item, depth + 1));
  }
  if (value && typeof value === 'object') {
    if (depth >= maxDepth) return censor;
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, sanitize(name, item, depth + 1)]),
    );
  }
  return value;
}

function wrap(logger: pino.Logger): StructuredLogger {
  const fields = (input: LogFields) => sanitize('', input, 0) as LogFields;
  return {
    debug: (event, input = {}) => logger.debug({ ...fields(input), event }),
    info: (event, input = {}) => logger.info({ ...fields(input), event }),
    warn: (event, input = {}) => logger.warn({ ...fields(input), event }),
    error: (event, input = {}) => logger.error({ ...fields(input), event }),
    child: input => wrap(logger.child(fields(input))),
    flush: () => new Promise<void>(resolve => logger.flush(() => resolve())),
  };
}

export function createStructuredLogger(input: LoggerOptions): StructuredLogger {
  const file = typeof input.destination === 'string' ? input.destination : null;
  const destination: pino.DestinationStream | undefined = file
    // Logs can describe user sessions, so the file is private to the current user.
    ? pino.destination({ dest: file, mkdir: true, sync: true, mode: 0o600 })
    : input.destination as pino.DestinationStream | undefined;
  // `mode` only applies when the file is created; logs written by older builds stay 0644 until we tighten them.
  if (file) {
    try {
      chmodSync(file, 0o600);
    } catch { /* best effort: a read-only volume must not break logging */ }
  }
  return wrap(pino({
    level: input.level ?? 'info',
    base: { service: input.service },
    timestamp: pino.stdTimeFunctions.isoTime,
  }, destination));
}
