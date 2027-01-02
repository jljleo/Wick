import { randomUUID } from 'node:crypto';
import { desktopCaptureResultSchema, type DesktopCaptureResult } from '../../src/desktop/desktop-contract.ts';
import { HELPER_PROTOCOL_VERSION } from '../../src/electron/macos-helper-contract.ts';
import type { MacosHelperSupervisor, MacosHelperLogEvent } from '../../src/electron/macos-helper.ts';

// Native protocol errors may contain a prefix of the raw response.
export function logHelperFailure({ level }: MacosHelperLogEvent) {
  if (level === 'warn') console.warn('Wick 原生助手通信异常');
  if (level === 'error') console.error('Wick 原生助手不可用');
}

const maxLongEdge = 1568;
const maxBase64Length = 2 * 1024 * 1024;

function validJpeg(frame: DesktopCaptureResult) {
  const { dataBase64, logicalBounds } = frame;
  if (frame.mimeType !== 'image/jpeg' || dataBase64.length > maxBase64Length ||
      Math.max(frame.imageWidth, frame.imageHeight) > maxLongEdge ||
      !logicalBounds.width || !logicalBounds.height) return false;
  const bytes = Buffer.from(dataBase64, 'base64');
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9 || bytes.toString('base64') !== dataBase64) return false;

  // Check the encoder's frame dimensions before the first scan, without decoding pixels.
  let hasFrame = false;
  for (let offset = 2; offset + 4 < bytes.length; ) {
    if (bytes[offset] !== 0xff) return false;
    const marker = bytes[offset + 1];
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length >= bytes.length - 2) return false;
    if (marker === 0xda) return hasFrame;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (hasFrame || length < 11 || bytes.readUInt16BE(offset + 5) !== frame.imageHeight ||
          bytes.readUInt16BE(offset + 7) !== frame.imageWidth) return false;
      hasFrame = true;
    }
    offset += 2 + length;
  }
  return false;
}

export async function captureScreen(
  helper: Pick<MacosHelperSupervisor, 'requestDesktop' | 'getStatus'>,
  allowed: () => boolean,
  cursorBounds: () => DesktopCaptureResult['logicalBounds'],
): Promise<string | undefined> {
  const deadline = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => deadline.resolve(undefined), 2_000);
  try {
    if (!allowed() || helper.getStatus() !== 'ready') return;
    const { x, y, width, height } = cursorBounds();
    if (width <= 0 || height <= 0) return;
    const frame = await Promise.race([helper.requestDesktop({
      v: HELPER_PROTOCOL_VERSION, id: randomUUID(), cmd: 'capture_screen',
      target: 'cursor_display', excludePid: process.pid, maxLongEdge, format: 'jpeg',
    }, desktopCaptureResultSchema), deadline.promise]);
    if (!frame || !allowed()) return;
    const actual = frame.logicalBounds;
    if (x !== actual.x || y !== actual.y || width !== actual.width || height !== actual.height) return;
    if (validJpeg(frame)) return frame.dataBase64;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
