import { z } from 'zod';

/** 急停条元数据：只有真实桌面操控进行中才有值，供伴侣快照与热键仲裁共用。 */
export const desktopControlBannerSchema = z.object({
  taskId: z.string().min(1),
  targetApp: z.string().min(1).max(120),
  actionSummary: z.string().min(1).max(200),
  stopShortcutLabel: z.string().min(1).max(40),
}).strict();
export type DesktopControlBanner = z.infer<typeof desktopControlBannerSchema>;
