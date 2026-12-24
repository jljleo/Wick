import { z } from 'zod';

export const desktopRectSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
}).strict();
export type DesktopRect = z.infer<typeof desktopRectSchema>;

export const desktopPermissionStateSchema = z.enum([
  'not-determined',
  'granted',
  'denied',
  'restricted',
  'unknown',
]);
export type DesktopPermissionState = z.infer<typeof desktopPermissionStateSchema>;

export const desktopPermissionsSchema = z.object({
  screenRecording: desktopPermissionStateSchema,
  accessibility: desktopPermissionStateSchema,
}).strict();
export type DesktopPermissions = z.infer<typeof desktopPermissionsSchema>;

export const desktopModifierSchema = z.enum(['command', 'shift', 'option', 'control']);
export type DesktopModifier = z.infer<typeof desktopModifierSchema>;

export const frontmostAppContextSchema = z.object({
  appName: z.string().min(1),
  bundleId: z.string().nullable(),
  pid: z.number().int().positive(),
  windowTitle: z.string().nullable(),
  windowId: z.number().int().positive().nullable().optional(),
  selectedText: z.string().nullable(),
}).strict();
export type FrontmostAppContext = z.infer<typeof frontmostAppContextSchema>;

export const desktopAxActionSchema = z.enum(['press', 'set_value', 'focus', 'select']);
export type DesktopAxAction = z.infer<typeof desktopAxActionSchema>;

export const desktopAxElementSchema = z.object({
  /** Short stable id (`e1`..`eN`) scoped to one observation. */
  ref: z.string().min(1),
  parentRef: z.string().min(1).nullable(),
  depth: z.number().int().nonnegative(),
  role: z.string().min(1),
  title: z.string().nullable(),
  value: z.string().nullable(),
  enabled: z.boolean(),
  actions: z.array(desktopAxActionSchema),
  bounds: desktopRectSchema.nullable(),
}).strict();
export type DesktopAxElement = z.infer<typeof desktopAxElementSchema>;

export const desktopAxObservationSchema = z.object({
  appName: z.string().min(1),
  bundleId: z.string().nullable(),
  pid: z.number().int().positive(),
  windowTitle: z.string().nullable(),
  logicalBounds: desktopRectSchema,
  elements: z.array(desktopAxElementSchema),
}).strict();
export type DesktopAxObservation = z.infer<typeof desktopAxObservationSchema>;

export const desktopCaptureTargetSchema = z.enum(['frontmost_window', 'cursor_display', 'window']);
export type DesktopCaptureTarget = z.infer<typeof desktopCaptureTargetSchema>;

export const desktopCaptureRequestSchema = z.object({
  target: desktopCaptureTargetSchema,
  windowId: z.number().int().positive().optional(),
  excludePid: z.number().int().positive().optional(),
  maxLongEdge: z.number().int().min(320).max(3840).optional(),
  format: z.enum(['jpeg', 'png']).optional(),
}).strict().refine(
  request => request.target !== 'window' || request.windowId !== undefined,
  { message: 'window capture needs windowId', path: ['windowId'] },
);
export type DesktopCaptureRequest = z.infer<typeof desktopCaptureRequestSchema>;

export const desktopCaptureResultSchema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png']),
  dataBase64: z.string().min(1),
  imageWidth: z.number().int().positive(),
  imageHeight: z.number().int().positive(),
  logicalBounds: desktopRectSchema,
  scaleFactor: z.number().finite().positive(),
  appName: z.string().min(1),
  bundleId: z.string().nullable(),
  windowTitle: z.string().nullable(),
  windowId: z.number().int().positive().nullable(),
}).strict();
export type DesktopCaptureResult = z.infer<typeof desktopCaptureResultSchema>;

export const desktopOpenRequestSchema = z.object({
  appName: z.string().min(1).optional(),
  bundleId: z.string().min(1).optional(),
  url: z.string().min(1).optional(),
}).strict();
export type DesktopOpenRequest = z.infer<typeof desktopOpenRequestSchema>;

export const desktopClickRequestSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  button: z.enum(['left', 'right']),
  clickCount: z.union([z.literal(1), z.literal(2)]),
}).strict();
export type DesktopClickRequest = z.infer<typeof desktopClickRequestSchema>;

export const desktopTypeRequestSchema = z.object({
  text: z.string().optional(),
  key: z.string().min(1).optional(),
  modifiers: z.array(desktopModifierSchema).optional(),
}).strict();
export type DesktopTypeRequest = z.infer<typeof desktopTypeRequestSchema>;

export const desktopScrollRequestSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  deltaX: z.number().finite(),
  deltaY: z.number().finite(),
}).strict();
export type DesktopScrollRequest = z.infer<typeof desktopScrollRequestSchema>;

export const desktopTakeoverReasonSchema = z.enum(['mouse_move', 'mouse_down', 'key_down']);
export type DesktopTakeoverReason = z.infer<typeof desktopTakeoverReasonSchema>;

export const desktopUserTakeoverEventSchema = z.object({
  reason: desktopTakeoverReasonSchema,
  ts: z.number().finite(),
}).strict();
export type DesktopUserTakeoverEvent = z.infer<typeof desktopUserTakeoverEventSchema>;

export const desktopOpenResultSchema = z.object({
  opened: z.boolean(),
  appName: z.string().optional(),
}).strict();

export const desktopPerformedResultSchema = z.object({
  performed: z.boolean(),
  // Present on click; a helper that stopped mid-way reports performed:false + aborted:true.
  aborted: z.boolean().optional(),
}).strict();

export const desktopTypeResultSchema = z.object({
  performed: z.boolean(),
  method: z.enum(['cgevent', 'clipboard_paste']),
  aborted: z.boolean().optional(),
}).strict();

export const desktopAbortResultSchema = z.object({ flushed: z.number().int().nonnegative() }).strict();

export const desktopFrontmostContextDataSchema = frontmostAppContextSchema.nullable();
export const desktopTakeoverSentinelResultSchema = z.object({ active: z.boolean() }).strict();

/** The six atomic desktop tools exposed to background Tasks only. */
export const desktopToolNameSchema = z.enum([
  'desktop_observe',
  'desktop_open',
  'desktop_ax_action',
  'desktop_click',
  'desktop_type',
  'desktop_scroll',
]);
export type DesktopToolName = z.infer<typeof desktopToolNameSchema>;

const approvalFields = {
  requiresApproval: z.boolean().optional(),
  riskReason: z.string().trim().min(1).max(300).optional(),
};

export const desktopToolInputSchema = z.discriminatedUnion('tool', [
  z.object({
    tool: z.literal('desktop_observe'),
    pid: z.number().int().positive().optional(),
    includeScreenshot: z.boolean().optional(),
  }).strict(),
  z.object({
    tool: z.literal('desktop_open'),
    appName: z.string().trim().min(1).max(200).optional(),
    bundleId: z.string().trim().min(1).max(200).optional(),
    url: z.string().trim().min(1).max(2048).optional(),
    ...approvalFields,
  }).strict().refine(input => Boolean(input.appName || input.bundleId || input.url), {
    message: 'desktop_open 需要 appName、bundleId 或 url',
  }),
  z.object({
    tool: z.literal('desktop_ax_action'),
    pid: z.number().int().positive(),
    ref: z.string().trim().min(1).max(40),
    action: desktopAxActionSchema,
    value: z.string().max(4000).optional(),
    ...approvalFields,
  }).strict(),
  z.object({
    tool: z.literal('desktop_click'),
    x: z.number().finite(),
    y: z.number().finite(),
    button: z.enum(['left', 'right']).optional(),
    clickCount: z.union([z.literal(1), z.literal(2)]).optional(),
    ...approvalFields,
  }).strict(),
  z.object({
    tool: z.literal('desktop_type'),
    text: z.string().max(8000).optional(),
    key: z.string().trim().min(1).max(40).optional(),
    modifiers: z.array(desktopModifierSchema).max(4).optional(),
    ...approvalFields,
  }).strict().refine(input => Boolean(input.text || input.key), {
    message: 'desktop_type 需要 text 或 key',
  }),
  z.object({
    tool: z.literal('desktop_scroll'),
    x: z.number().finite(),
    y: z.number().finite(),
    deltaX: z.number().finite().optional(),
    deltaY: z.number().finite(),
  }).strict(),
]);
export type DesktopToolInput = z.infer<typeof desktopToolInputSchema>;

/** Standardized desktop-action evidence; never carries pixels or typed text. */
export const desktopActionSchema = z.object({
  tool: desktopToolNameSchema,
  targetApp: z.string().min(1).max(120),
  outcome: z.enum(['completed', 'failed']),
  code: z.string().max(100).optional(),
  summary: z.string().min(1).max(1000),
  mutating: z.boolean(),
}).strict();
export type DesktopAction = z.infer<typeof desktopActionSchema>;

export const DESKTOP_MUTATING_TOOLS: ReadonlySet<DesktopToolName> = new Set([
  'desktop_open', 'desktop_ax_action', 'desktop_click', 'desktop_type', 'desktop_scroll',
]);
