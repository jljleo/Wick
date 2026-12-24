export type Dictation = {
  token: string;
  appName: string;
  canStart?: () => Promise<boolean>;
  insert: (text: string, signal: AbortSignal) => Promise<boolean>;
};

// 只处理有明确停顿和纠正标记的同单位时间，保留含糊的数字、人名和引文。
export function tidyDictation(text: string): string {
  const original = text.trim();
  if (!/\p{Script=Han}/u.test(original) || /[“”「」『』"`]/u.test(original)) return original;
  const result = original
    .replace(/^(?:(?:嗯+|呃+|那个)[，,、\s]+)+/u, '')
    .replace(/(我们|你们|我(?!们)|你(?!们)|这个|就是|然后)(?:[，,、\s]+\1(?!们))+/gu, '$1')
    .replace(/(今早|今天|明天|后天|早上|上午|中午|下午|傍晚|晚上|凌晨)[零一二两三四五六七八九十\d]{1,3}点[，,\s]+不对[，,\s]+([零一二两三四五六七八九十\d]{1,3})点/gu, '$1$2点')
    .replace(/[,，]+$/u, '').trim();
  if (!result) return original;
  if (!/\p{Script=Han}$/u.test(result)) return result;
  return result + (/[吗呢]$/u.test(result) ? '？' : '。');
}
