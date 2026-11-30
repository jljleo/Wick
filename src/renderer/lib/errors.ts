export function formatUiError(error: unknown): { code: string | null; message: string } {
  if (error instanceof Error) {
    const code = 'code' in error && typeof error.code === 'string' ? error.code : null;
    return { code, message: error.message || '操作失败，请重试。' };
  }
  return { code: null, message: '操作失败，请重试。' };
}
