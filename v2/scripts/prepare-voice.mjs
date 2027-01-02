import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const voicePrivacy = {
  NSMicrophoneUsageDescription: 'Wick 仅在你按住语音输入键时使用麦克风，在设备上识别语音，不保留原音。松开后将转写文字提交到 Home。',
  NSSpeechRecognitionUsageDescription: 'Wick 在设备上识别你按住语音输入键时说的话，不保留原音。松开后将转写文字提交到 Home。',
  NSScreenCaptureUsageDescription: '发送文字或松开语音输入键时，Wick 截取指针所在屏幕，仅在内存中保留截图。当前模型可按需查看截图。取消语音输入后即丢弃本次截图，重发消息不会重新截图。',
};

export function verifyHelperPrivacy(embedded) {
  for (const [key, text] of Object.entries(voicePrivacy)) {
    if (!embedded.includes(key) || !embedded.includes(text)) throw new Error('wick-helper 权限说明不匹配 ' + key);
  }
}

export async function verifyBundle({ appOutDir, packager }) {
  const target = join(appOutDir, 'Wick V2.app/Contents/Resources/native/wick-voice');
  const stat = await lstat(target);
  if (!stat.isFile() || !stat.size || !(stat.mode & 0o100)) throw new Error('wick-voice 缺失或不可执行');
  const source = join(packager.projectDir, 'dist/native/wick-voice');
  if (!(await readFile(target)).equals(await readFile(source))) throw new Error('wick-voice 与本次构建不符');
}
