import { z } from 'zod';

export const HELPER_PROTOCOL_VERSION = 1;
export const HELPER_MAX_LINE_BYTES = 256 * 1024;

export const HELPER_CAPABILITIES = [
  'display_geometry',
  'drag_monitor',
  'screen_capture',
  'desktop_control',
  'native_speech',
] as const;
export const helperCapabilitySchema = z.enum(HELPER_CAPABILITIES);
export type HelperCapability = z.infer<typeof helperCapabilitySchema>;

export const helperStatusSchema = z.enum(['ready', 'degraded', 'unsupported']);
export type HelperStatus = z.infer<typeof helperStatusSchema>;

export const helperRectSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
}).strict();
export type HelperRect = z.infer<typeof helperRectSchema>;

export const helperDisplayMetricsSchema = z.object({
  displayId: z.number().int(),
  bounds: helperRectSchema,
  safeAreaTop: z.number().finite().nonnegative(),
  hasNotch: z.boolean(),
  notchRect: helperRectSchema.nullable(),
  auxiliaryTopLeft: helperRectSchema.nullable(),
  auxiliaryTopRight: helperRectSchema.nullable(),
}).strict();
export type HelperDisplayMetrics = z.infer<typeof helperDisplayMetricsSchema>;

export const helperDisplaysDataSchema = z.array(helperDisplayMetricsSchema);

export const helperDragZoneSchema = z.object({
  displayId: z.number().int(),
  rect: helperRectSchema,
}).strict();
export type HelperDragZone = z.infer<typeof helperDragZoneSchema>;

const protocolVersion = z.literal(HELPER_PROTOCOL_VERSION);

export const helperRequestSchema = z.discriminatedUnion('cmd', [
  z.object({ v: protocolVersion, id: z.string().min(1), cmd: z.literal('ping') }).strict(),
  z.object({ v: protocolVersion, id: z.string().min(1), cmd: z.literal('get_displays') }).strict(),
  z.object({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('set_drag_zones'),
    zones: z.array(helperDragZoneSchema).max(32),
  }).strict(),
  z.object({ v: protocolVersion, id: z.string().min(1), cmd: z.literal('shutdown') }).strict(),
]);
export type HelperRequest = z.infer<typeof helperRequestSchema>;

export const helperReadyEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('ready'),
  capabilities: z.array(helperCapabilitySchema),
}).strict();

export const helperDisplaysChangedEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('displays_changed'),
  displays: helperDisplaysDataSchema,
}).strict();

export const helperDragStateSchema = z.object({
  active: z.boolean(),
  hasFiles: z.boolean(),
  displayId: z.number().int().nullable(),
  cursor: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
  inWakeZone: z.boolean(),
}).strict();
export type HelperDragState = z.infer<typeof helperDragStateSchema>;

export const helperDragStateEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('drag_state'),
  ...helperDragStateSchema.shape,
}).strict();

export const helperResponseSchema = z.union([
  z.object({
    v: protocolVersion,
    kind: z.literal('response'),
    id: z.string().min(1),
    ok: z.literal(true),
    data: z.unknown(),
  }).strict(),
  z.object({
    v: protocolVersion,
    kind: z.literal('response'),
    id: z.string().min(1),
    ok: z.literal(false),
    error: z.object({ code: z.string().min(1), message: z.string().min(1) }).strict(),
  }).strict(),
]);

export const helperInboundMessageSchema = z.union([
  helperReadyEventSchema,
  helperDisplaysChangedEventSchema,
  helperDragStateEventSchema,
  helperResponseSchema,
]);
export type HelperInboundMessage = z.infer<typeof helperInboundMessageSchema>;

export function convertAppKitRectToElectron(cocoaRect: HelperRect, primaryScreenHeight: number): HelperRect {
  return {
    x: cocoaRect.x,
    y: primaryScreenHeight - (cocoaRect.y + cocoaRect.height),
    width: cocoaRect.width,
    height: cocoaRect.height,
  };
}

export function deriveNotchGeometry(input: {
  bounds: HelperRect;
  safeAreaTop: number;
  auxiliaryTopLeft: HelperRect | null;
  auxiliaryTopRight: HelperRect | null;
}): Pick<HelperDisplayMetrics, 'hasNotch' | 'notchRect'> {
  const { bounds, safeAreaTop, auxiliaryTopLeft, auxiliaryTopRight } = input;
  if (
    safeAreaTop <= 0
    || auxiliaryTopLeft === null
    || auxiliaryTopRight === null
    || auxiliaryTopRight.x <= auxiliaryTopLeft.x + auxiliaryTopLeft.width
  ) {
    return { hasNotch: false, notchRect: null };
  }
  return {
    hasNotch: true,
    notchRect: {
      x: auxiliaryTopLeft.x + auxiliaryTopLeft.width,
      y: bounds.y,
      width: auxiliaryTopRight.x - (auxiliaryTopLeft.x + auxiliaryTopLeft.width),
      height: safeAreaTop,
    },
  };
}
