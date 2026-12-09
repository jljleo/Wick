import { z } from 'zod';

export const WEB_FETCH_CAPABILITY_ID = 'web_fetch' as const;
export const WEB_FETCH_MAX_BYTES = 5 * 1024 * 1024;
export const WEB_FETCH_TIMEOUT_MS = 15_000;
export const WEB_FETCH_MAX_REDIRECTS = 5;
export const WEB_FETCH_MAX_TEXT_CHARS = 24_000;

export const webFetchActionSchema = z.object({
  name: z.literal('web_fetch'),
  url: z.string().trim().min(1).max(2048),
  maxChars: z.number().int().min(500).max(WEB_FETCH_MAX_TEXT_CHARS).optional(),
}).strict();
export type WebFetchAction = z.infer<typeof webFetchActionSchema>;

export const webFetchEscalationHintSchema = z.enum([
  'login_required',
  'anti_bot',
  'dynamic_spa_empty',
  'unsupported_content',
]);
export type WebFetchEscalationHint = z.infer<typeof webFetchEscalationHintSchema>;

export type WebFetchResult = {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  title: string;
  text: string;
  truncated: boolean;
  links: Array<{ text: string; url: string }>;
  escalationHint?: WebFetchEscalationHint;
};

export type WebFetchAddress = { address: string; family: 4 | 6 };
export type WebFetchLookup = (hostname: string) => Promise<WebFetchAddress[]>;
export type WebFetchRequestInit = RequestInit & {
  /** The exact addresses validated for this hop; transports must connect to one of them. */
  addresses?: WebFetchAddress[];
};
export type WebFetchTransport = {
  lookup: WebFetchLookup;
  fetch: (input: string, init?: WebFetchRequestInit) => Promise<Response>;
};
