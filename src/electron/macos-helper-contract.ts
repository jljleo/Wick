import { z } from 'zod';
import {
  desktopAxActionSchema,
  desktopCaptureRequestSchema,
  desktopClickRequestSchema,
  desktopOpenRequestSchema,
  desktopScrollRequestSchema,
  desktopTakeoverReasonSchema,
  desktopTypeRequestSchema,
} from '../desktop/desktop-contract.ts';

export const HELPER_PROTOCOL_VERSION = 1;
/** Non-response event frames stay small so a runaway stream cannot exhaust host memory. */
export const HELPER_MAX_EVENT_LINE_BYTES = 256 * 1024;
/** Single-frame screen captures travel as base64 inside one response line. */
export const HELPER_MAX_RESPONSE_LINE_BYTES = 8 * 1024 * 1024;
export const HELPER_MAX_LINE_BYTES = HELPER_MAX_EVENT_LINE_BYTES;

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

const dictationKeySchema = z.enum(['RightOption', 'LeftOption', 'Fn']);
export const helperVoiceKeySchema = z.enum(['right_option', 'left_option', 'fn', 'custom', 'none']);
export type HelperVoiceKey = z.infer<typeof helperVoiceKeySchema>;

export const helperVoiceHotkeyActionSchema = z.enum(['ptt_prepare', 'ptt_start', 'ptt_end', 'hands_free_toggle', 'cancel']);
export type HelperVoiceHotkeyAction = z.infer<typeof helperVoiceHotkeyActionSchema>;

export const helperPermissionStateSchema = z.enum([
  'not-determined',
  'granted',
  'denied',
  'restricted',
  'unknown',
]);
export type HelperPermissionState = z.infer<typeof helperPermissionStateSchema>;

export const helperSpeechPermissionsSchema = z.object({
  microphone: helperPermissionStateSchema,
  speechRecognition: helperPermissionStateSchema,
}).strict();
export type HelperSpeechPermissions = z.infer<typeof helperSpeechPermissionsSchema>;
export const helperVoiceHotkeyResultSchema = z.object({
  key: helperVoiceKeySchema,
  holdMs: z.number().int().nonnegative(),
  tapActive: z.boolean(),
  accessibility: helperPermissionStateSchema,
}).strict();
export type HelperVoiceHotkeyResult = z.infer<typeof helperVoiceHotkeyResultSchema>;

export const helperSttErrorCodeSchema = z.enum([
  'microphone_denied',
  'speech_recognition_denied',
  'native_offline_unavailable',
  'capture_failed',
]);
export type HelperSttErrorCode = z.infer<typeof helperSttErrorCodeSchema>;

export const helperPlaybackEndedReasonSchema = z.enum(['completed', 'interrupted', 'error']);
export type HelperPlaybackEndedReason = z.infer<typeof helperPlaybackEndedReasonSchema>;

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
  z.object({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('set_outside_click_guard'),
    active: z.boolean(),
    excludeRect: helperRectSchema.optional(),
  }).strict(),
  z.object({ v: protocolVersion, id: z.string().min(1), cmd: z.literal('shutdown') }).strict(),
  z.object({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('set_voice_hotkey'),
    key: helperVoiceKeySchema,
    dictationKey: dictationKeySchema.optional(),
    holdMs: z.number().int().min(0).max(5_000),
    keyCode: z.number().int().min(0).max(255).optional(),
    modifier: z.enum(['option', 'control', 'shift', 'command', 'function']).optional(),
  }).strict(),
  z.object({
    v: protocolVersion, id: z.string().min(1), cmd: z.literal('finish_dictation'),
    token: z.uuid(), text: z.string().min(1).max(20_000),
  }).strict(),
  z.object({ v: protocolVersion, id: z.string().min(1), cmd: z.literal('get_speech_permissions') }).strict(),
  z.object({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('start_audio_capture'),
    mode: z.enum(['pcm_stream', 'native_stt']),
    locale: z.enum(['auto', 'zh', 'en']),
  }).strict(),
  z.object({ v: protocolVersion, id: z.string().min(1), cmd: z.literal('stop_audio_capture') }).strict(),
  z.object({ v: protocolVersion, id: z.string().min(1), cmd: z.literal('cancel_audio_capture') }).strict(),
  z.object({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('speak_native'),
    text: z.string().min(1).max(20_000),
    rate: z.number().finite().min(0.5).max(2),
  }).strict(),
  z.object({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('play_pcm'),
    sampleRate: z.number().finite().positive().max(192_000),
    pcmBase64: z.string(),
    final: z.boolean(),
  }).strict(),
  z.object({ v: protocolVersion, id: z.string().min(1), cmd: z.literal('stop_playback') }).strict(),
  z.object({ v: protocolVersion, id: z.string().min(1), cmd: z.literal('get_desktop_permissions') }).strict(),
  z.object({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('get_frontmost_context'),
    includeSelectedText: z.boolean().optional(),
  }).strict(),
  desktopCaptureRequestSchema.extend({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('capture_screen'),
  }),
  z.object({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('observe_ax'),
    pid: z.number().int().positive().optional(),
    windowId: z.number().int().positive().optional(),
    maxDepth: z.number().int().min(1).max(12).optional(),
    maxNodes: z.number().int().min(1).max(2_000).optional(),
    timeoutMs: z.number().int().min(100).max(10_000).optional(),
  }).strict(),
  desktopOpenRequestSchema.extend({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('desktop_open'),
  }),
  z.object({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('desktop_ax_action'),
    pid: z.number().int().positive(),
    ref: z.string().min(1),
    action: desktopAxActionSchema,
    value: z.string().optional(),
  }).strict(),
  desktopClickRequestSchema.extend({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('desktop_click'),
  }),
  desktopTypeRequestSchema.extend({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('desktop_type'),
  }),
  desktopScrollRequestSchema.extend({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('desktop_scroll'),
  }),
  z.object({
    v: protocolVersion,
    id: z.string().min(1),
    cmd: z.literal('set_takeover_sentinel'),
    active: z.boolean(),
    moveThresholdPt: z.number().finite().min(1).max(64).optional(),
  }).strict(),
  z.object({ v: protocolVersion, id: z.string().min(1), cmd: z.literal('abort_desktop_control') }).strict(),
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

const dictationEventSchema = z.discriminatedUnion('action', [
  z.object({
    v: protocolVersion, kind: z.literal('event'), event: z.literal('dictation_hotkey'),
    action: z.literal('prepare'), token: z.uuid(), key: dictationKeySchema,
  }).strict(),
  z.object({
    v: protocolVersion, kind: z.literal('event'), event: z.literal('dictation_hotkey'),
    action: z.enum(['start', 'unavailable']), token: z.uuid(), appName: z.string().trim().min(1).max(200), key: dictationKeySchema,
  }).strict(),
  z.object({
    v: protocolVersion, kind: z.literal('event'), event: z.literal('dictation_hotkey'),
    action: z.enum(['end', 'cancel']), token: z.uuid(),
  }).strict(),
]);
export type DictationEvent = z.infer<typeof dictationEventSchema>;
export type HelperHotkeyInput = Omit<Extract<HelperRequest, { cmd: 'set_voice_hotkey' }>, 'v' | 'id' | 'cmd'>;

export const helperVoiceHotkeyEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('voice_hotkey'),
  action: helperVoiceHotkeyActionSchema,
}).strict();

export const helperAudioChunkEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('audio_chunk'),
  pcmBase64: z.string(),
  sampleRate: z.literal(16_000),
  rmsLevel: z.number().min(0).max(1),
}).strict();

export const helperAudioLevelEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('audio_level'),
  rmsLevel: z.number().min(0).max(1),
}).strict();

export const helperNativeSttPartialEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('native_stt_partial'),
  text: z.string(),
}).strict();

export const helperNativeSttFinalEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('native_stt_final'),
  text: z.string(),
}).strict();

export const helperNativeSttErrorEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('native_stt_error'),
  code: helperSttErrorCodeSchema,
  message: z.string(),
}).strict();

export const helperPlaybackEndedEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('playback_ended'),
  reason: helperPlaybackEndedReasonSchema,
}).strict();

export type HelperAudioChunkEvent = z.infer<typeof helperAudioChunkEventSchema>;

export const helperUserTakeoverEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('user_takeover'),
  data: z.object({
    reason: desktopTakeoverReasonSchema,
    ts: z.number().finite(),
  }).strict(),
}).strict();
export type HelperUserTakeoverEvent = z.infer<typeof helperUserTakeoverEventSchema>;

export const helperOutsideClickEventSchema = z.object({
  v: protocolVersion,
  kind: z.literal('event'),
  event: z.literal('outside_click'),
  cursor: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
}).strict();
export type HelperOutsideClickEvent = z.infer<typeof helperOutsideClickEventSchema>;
export const helperAccessibilityChangedEventSchema = z.object({
  v: protocolVersion, kind: z.literal('event'), event: z.literal('accessibility_changed'),
  accessibility: helperPermissionStateSchema, tapActive: z.boolean(),
}).strict();

export const helperInboundMessageSchema = z.union([
  helperReadyEventSchema,
  helperDisplaysChangedEventSchema,
  helperDragStateEventSchema,
  helperVoiceHotkeyEventSchema,
  dictationEventSchema,
  helperAudioChunkEventSchema,
  helperAudioLevelEventSchema,
  helperNativeSttPartialEventSchema,
  helperNativeSttFinalEventSchema,
  helperNativeSttErrorEventSchema,
  helperPlaybackEndedEventSchema,
  helperUserTakeoverEventSchema,
  helperOutsideClickEventSchema,
  helperAccessibilityChangedEventSchema,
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
