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

function wrap(logger: pino.Logger): StructuredLogger {
  return {
    debug: (event, fields = {}) => logger.debug({ ...fields, event }),
    info: (event, fields = {}) => logger.info({ ...fields, event }),
    warn: (event, fields = {}) => logger.warn({ ...fields, event }),
    error: (event, fields = {}) => logger.error({ ...fields, event }),
    child: fields => wrap(logger.child(fields)),
    flush: () => new Promise<void>(resolve => logger.flush(() => resolve())),
  };
}

export function createStructuredLogger(input: LoggerOptions): StructuredLogger {
  const destination = typeof input.destination === 'string'
    ? pino.destination({ dest: input.destination, mkdir: true, sync: true })
    : input.destination;
  return wrap(pino({
    level: input.level ?? 'info',
    base: { service: input.service },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'apiKey', '*.apiKey',
        'token', '*.token',
        'secret', '*.secret',
        'password', '*.password',
        'authorization', '*.authorization',
        'text', '*.text',
        'answer', '*.answer',
        'prompt', '*.prompt',
        'value', '*.value',
        'cookie', '*.cookie',
        'path', '*.path',
        'url', '*.url',
      ],
      censor: '[REDACTED]',
    },
  }, destination));
}
