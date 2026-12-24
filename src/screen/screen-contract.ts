import { z } from 'zod';
import { MAX_IMAGE_BASE64_LENGTH } from '../core/agent-contract.ts';

export const screenSettingsV1Schema = z.object({
  version: z.literal(1),
  ephemeral: z.boolean(),
}).strict();

export const screenSettingsSchema = z.object({
  version: z.literal(2),
  autoContextEnabled: z.boolean(),
  desktopControlEnabled: z.boolean(),
  ephemeral: z.boolean(),
}).strict();

export const screenSettingsPatchSchema = z.object({
  autoContextEnabled: z.boolean().optional(),
  desktopControlEnabled: z.boolean().optional(),
  ephemeral: z.boolean().optional(),
}).strict();

export type ScreenSettings = z.infer<typeof screenSettingsSchema>;
export type ScreenSettingsPatch = z.infer<typeof screenSettingsPatchSchema>;

export const screenPermissionStatusSchema = z.enum([
  'granted',
  'denied',
  'restricted',
  'not-determined',
  'unknown',
]);
export type ScreenPermissionStatus = z.infer<typeof screenPermissionStatusSchema>;

export const screenWindowSourceSchema = z.object({
  id: z.string().min(1).max(300),
  name: z.string().min(1).max(200),
  thumbnailDataUrl: z.string().min(1),
}).strict();
export type ScreenWindowSource = z.infer<typeof screenWindowSourceSchema>;

export const captureScreenInputSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('cursor-display') }).strict(),
  z.object({ mode: z.literal('window'), sourceId: z.string().min(1).max(300) }).strict(),
]);
export type CaptureScreenInput = z.infer<typeof captureScreenInputSchema>;

export const stagedImageSourceSchema = z.enum(['screen', 'window', 'paste', 'drop', 'picker']);
export type StagedImageSource = z.infer<typeof stagedImageSourceSchema>;

export const stagedImageViewSchema = z.object({
  id: z.uuid(),
  source: stagedImageSourceSchema,
  label: z.string().min(1).max(200),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
  previewDataUrl: z.string().min(1),
  byteLength: z.number().int().positive(),
}).strict();
export type StagedImageView = z.infer<typeof stagedImageViewSchema>;

const imageMimeTypeSchema = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const inlineStageInputSchema = z.object({
  source: z.enum(['paste', 'drop']),
  label: z.string().trim().min(1).max(200),
  mimeType: imageMimeTypeSchema.optional(),
  dataBase64: z.string().min(1).max(MAX_IMAGE_BASE64_LENGTH),
}).strict();
export const stageImageAttachmentInputSchema = inlineStageInputSchema;
export type StageImageAttachmentInput = z.infer<typeof stageImageAttachmentInputSchema>;

export interface ScreenOsPort {
  getPermissionStatus(): ScreenPermissionStatus | Promise<ScreenPermissionStatus>;
  openPermissionSettings(): Promise<void>;
  listWindows(): Promise<ScreenWindowSource[]>;
  captureCursorDisplay(): Promise<{ label: string; png: Buffer }>;
  captureWindow(sourceId: string): Promise<{ label: string; png: Buffer }>;
  createThumbnail?(bytes: Buffer, mimeType: string): { bytes: Buffer; mimeType: 'image/jpeg' } | null;
}


