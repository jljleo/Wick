import { z } from 'zod';
import { UserError } from '../storage/domain.ts';

export const DEFAULT_BRIDGE_PORT = 37219;
export const BRIDGE_WS_PATH = '/bridge';
// Accommodate a 10 MiB PNG screenshot after Base64 expansion inside JSON (~13.4 MiB).
export const MAX_BRIDGE_PAYLOAD_BYTES = 16 * 1024 * 1024;

export const browserIdSchema = z.string().trim().min(1).max(120);

export const browserTabSchema = z.object({
  tabId: z.number().int().positive(),
  windowId: z.number().int().nonnegative(),
  title: z.string().max(500),
  url: z.string().max(4096),
  favIconUrl: z.string().max(4096).optional(),
  openerTabId: z.number().int().positive().optional(),
  active: z.boolean(),
  pinned: z.boolean(),
  debuggerAttached: z.boolean().default(false),
}).strict();
export type BrowserTab = z.infer<typeof browserTabSchema>;

export type ActiveBrowserTabContext = {
  browserId: string;
  browserName: string;
  tabId: number;
  title: string;
  url: string;
};

export interface BrowserInstance {
  browserId: string;
  browserName: string;
  connectedAt: number;
  focusedWindowId?: number;
  tabs: BrowserTab[];
}

export const pendingBrowserPairingSchema = z.object({
  requestId: z.uuid(),
  browserId: browserIdSchema,
  browserName: z.string().trim().min(1).max(60),
  verificationCode: z.string().regex(/^\d{4}$/),
  createdAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
}).strict();
export type PendingBrowserPairing = z.infer<typeof pendingBrowserPairingSchema>;

export interface PairedBrowserSummary {
  browserId: string;
  browserName: string;
  approvedAt: number;
  connected: boolean;
}

export interface BrowserTreeSnapshot {
  running: boolean;
  port: number | null;
  error: string | null;
  browsers: BrowserInstance[];
  pendingPairings: PendingBrowserPairing[];
}

export interface BrowserBridgeInfo {
  running: boolean;
  port: number | null;
  error: string | null;
  extensionPath: string;
  pairedBrowsers: PairedBrowserSummary[];
}

export const focusBrowserTabInputSchema = z.object({
  browserId: browserIdSchema,
  tabId: z.number().int().positive(),
}).strict();
export type FocusBrowserTabInput = z.infer<typeof focusBrowserTabInputSchema>;

export const respondBrowserPairingInputSchema = z.object({
  requestId: z.uuid(),
  approved: z.boolean(),
}).strict();
export type RespondBrowserPairingInput = z.infer<typeof respondBrowserPairingInputSchema>;

export const revokeBrowserPairingInputSchema = z.object({
  browserId: browserIdSchema,
}).strict();
export type RevokeBrowserPairingInput = z.infer<typeof revokeBrowserPairingInputSchema>;

export const extensionMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    browserId: browserIdSchema,
    browserName: z.string().trim().min(1).max(60),
    pairingToken: z.string().min(1).max(128),
  }).strict(),
  z.object({
    type: z.literal('pair_request'),
    browserId: browserIdSchema,
    browserName: z.string().trim().min(1).max(60),
  }).strict(),
  z.object({
    type: z.literal('tabs_snapshot'),
    tabs: z.array(browserTabSchema).max(500),
    focusedWindowId: z.number().int().nonnegative().optional(),
  }).strict(),
  z.object({
    type: z.literal('window_focused'),
    windowId: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    type: z.literal('tab_upserted'),
    tab: browserTabSchema,
  }).strict(),
  z.object({
    type: z.literal('tab_removed'),
    tabId: z.number().int().positive(),
  }).strict(),
  z.object({
    type: z.literal('response'),
    id: z.string().min(1).max(120),
    ok: z.boolean(),
    result: z.unknown().optional(),
    error: z.string().max(1000).optional(),
  }).strict(),
  z.object({
    type: z.literal('cdp_event'),
    tabId: z.number().int().positive(),
    sessionId: z.string().min(1).max(200).optional(),
    method: z.string().min(1).max(200),
    params: z.unknown().optional(),
  }).strict(),
  z.object({
    type: z.literal('heartbeat'),
  }).strict(),
  z.object({
    type: z.literal('cdp_detached'),
    tabId: z.number().int().positive(),
    reason: z.string().max(200).optional(),
  }).strict(),
]);
export type ExtensionMessage = z.infer<typeof extensionMessageSchema>;

export type HostCommand =
  | { type: 'welcome'; browserId: string }
  | { type: 'pair_pending'; requestId: string; verificationCode: string; expiresAt: number }
  | { type: 'pair_approved'; browserId: string; pairingToken: string }
  | { type: 'pair_rejected'; reason: 'denied' | 'expired' | 'busy' }
  | { type: 'focus_tab'; id: string; tabId: number }
  | { type: 'open_tab'; id: string; url: string; background?: boolean; groupTitle?: string }
  | { type: 'close_tab'; id: string; tabId: number }
  | { type: 'debugger_attach'; id: string; tabId: number }
  | { type: 'debugger_detach'; id: string; tabId: number }
  | { type: 'debugger_send'; id: string; tabId: number; method: string; params?: unknown; sessionId?: string };

export interface BrowserCdpEvent {
  browserId: string;
  tabId: number;
  sessionId?: string;
  method: string;
  params?: unknown;
}

export interface BrowserTabDetachedEvent {
  browserId: string;
  tabId: number;
  reason: string;
}

export interface BrowserTabUpsertedEvent {
  browserId: string;
  tab: BrowserTab;
  created: boolean;
}

export function validateHttpUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new UserError('网页链接格式无效。', 400);
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new UserError('仅支持打开不带凭据的 http 或 https 网页链接。', 400);
  }
  return parsed.href;
}

// Browser action schemas live with the browser capability, not with the generic host protocol.
const target = { browserId: browserIdSchema, tabId: z.number().int().positive() };
const safeUrl = z.string().trim().min(1).max(2048).refine(value => {
  try { validateHttpUrl(value); return true; } catch { return false; }
});

export const openBrowserTabInputSchema = z.object({
  browserId: browserIdSchema,
  url: safeUrl,
}).strict();
export type OpenBrowserTabInput = z.infer<typeof openBrowserTabInputSchema>;
export const BROWSER_KEYS = ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Space'] as const;
export const browserKeySchema = z.enum(BROWSER_KEYS);
export const browserActionSchema = z.union([
  z.object({ name: z.literal('list_tabs') }).strict(),
  z.object({ name: z.literal('open_tab'), browserId: browserIdSchema, url: safeUrl, background: z.boolean().optional() }).strict(),
  z.object({ name: z.literal('focus_tab'), ...target }).strict(),
  z.object({ name: z.literal('navigate'), ...target, url: safeUrl }).strict(),
  z.object({ name: z.literal('observe'), ...target, screenshot: z.boolean().optional() }).strict(),
  z.object({ name: z.literal('click'), ...target, ref: z.string().min(1).max(100) }).strict(),
  z.object({ name: z.literal('fill'), ...target, ref: z.string().min(1).max(100), text: z.string().max(20000), submit: z.boolean().optional() }).strict(),
  z.object({ name: z.literal('press'), ...target, key: browserKeySchema }).strict(),
  z.object({ name: z.literal('scroll'), ...target, direction: z.enum(['up', 'down']) }).strict(),
  z.object({ name: z.literal('wait_for'), ...target, text: z.string().min(1).max(1000) }).strict(),
  z.object({ name: z.literal('wait_for'), ...target, ms: z.number().int().min(0).max(60000) }).strict(),
]);
export type BrowserAction = z.infer<typeof browserActionSchema>;
export const browserResultDataSchema = z.object({
  tree: z.object({ running: z.boolean(), port: z.number().nullable(), error: z.string().nullable(),
    browsers: z.array(z.object({ browserId: browserIdSchema, browserName: z.string(), connectedAt: z.number(), focusedWindowId: z.number().int().nonnegative().optional(), tabs: z.array(browserTabSchema) }).strict()),
  }).strict().optional(),
  tabId: z.number().int().positive().optional(),
  openedTab: z.object({
    tabId: z.number().int().positive(),
    title: z.string().max(500),
    url: z.string().max(4096),
  }).strict().optional(),
  title: z.string().optional(), url: z.string().optional(), snapshot: z.string().max(30000).optional(),
  screenshot: z.string().max(1000).optional(), x: z.number().finite().optional(), y: z.number().finite().optional(),
}).strict();
export type BrowserResultData = z.infer<typeof browserResultDataSchema>;
