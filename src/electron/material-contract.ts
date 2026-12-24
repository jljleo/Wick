import { z } from 'zod';
import type { AppTheme } from './window-topology.ts';

// The host resolves every reference. No HTML, data URLs, window handles or authority come from a model.
export const materialSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('message'), taskId: z.uuid(), messageId: z.uuid() }).strict(),
  z.object({
    kind: z.literal('image'), taskId: z.uuid(), sessionId: z.uuid(),
    eventId: z.number().int().positive(), path: z.string().min(1).max(1000),
  }).strict(),
  z.object({ kind: z.literal('codex'), externalSessionId: z.uuid(), dispatchId: z.uuid() }).strict(),
]);
export type MaterialSource = z.infer<typeof materialSourceSchema>;

const fraction = z.number().min(0).max(1);
const region = z.object({
  x: fraction, y: fraction, width: fraction.positive(), height: fraction.positive(),
}).strict().refine(rect => rect.x + rect.width <= 1 && rect.y + rect.height <= 1);
const noteSchema = z.object({
  body: z.string().trim().min(1).max(2000), quote: z.string().min(1).max(2000).optional(),
  region: region.optional(),
}).strict().refine(note => !(note.quote && note.region));
export type MaterialNote = z.infer<typeof noteSchema>;
export const materialNotesSchema = z.array(noteSchema).max(50);
const revision = z.number().int().nonnegative();
const range = { revision, start: z.number().int().nonnegative(), end: z.number().int().positive() };
const validRange = ({ start, end }: { start: number; end: number }) => start < end && end - start <= 8000;
export const materialTextSchema = z.string().max(100000);
export const materialActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read') }).strict(),
  z.object({ action: z.literal('pin'), pinned: z.boolean() }).strict(),
  z.object({ action: z.literal('focus'), enabled: z.boolean() }).strict(),
  z.object({ action: z.literal('arrange') }).strict(),
  z.object({ action: z.literal('save'), revision, text: materialTextSchema.optional(), notes: materialNotesSchema }).strict(),
  z.object({ action: z.literal('keep'), revision, kept: z.boolean() }).strict(),
  z.object({ action: z.literal('restore'), revision, version: revision }).strict(),
  z.object({ action: z.literal('quote'), ...range }).strict().refine(validRange),
  z.object({
    action: z.literal('rewrite'), ...range, style: z.enum(['shorten', 'alternative']),
  }).strict().refine(validRange),
  z.object({ action: z.literal('export'), revision }).strict(),
  z.object({ action: z.literal('source') }).strict(),
  z.object({ action: z.literal('close') }).strict(),
  z.object({ action: z.literal('stay') }).strict(),
]);
export type MaterialAction = z.infer<typeof materialActionSchema>;

export type MaterialEntry = {
  source: MaterialSource;
  title: string;
  origin: string;
  preview: string;
  updatedAt: string;
  kept: boolean;
  open: boolean;
};
export type MaterialLayout = {
  theme: AppTheme;
  reduceMotion: boolean;
  pinned: boolean;
  focused: boolean;
  count: number;
};
export type MaterialView = MaterialLayout & {
  title: string;
  origin: string;
  original: string;
  image?: string;
  editable: boolean;
  text: string;
  notes: MaterialNote[];
  kept: boolean;
  revision: number;
  history: { version: number; at: string; text: string }[];
};
export type MaterialResult = {
  view?: MaterialView;
  candidate?: string;
  notice?: string;
};
export type MaterialPanelEvent =
  | { kind: 'material-layout'; layout: MaterialLayout }
  | { kind: 'material-close' }
  | { kind: 'material-capture'; captureId: string }
  | { kind: 'material-command'; captureId: string; command: 'shorten' | 'alternative' | 'undo' | 'quote' };
