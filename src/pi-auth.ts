/** Map SDK failures to fixed messages; SDK response bodies can contain credentials. */
export function authenticationFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause && typeof cause === 'object' && 'code' in cause ? String(cause.code) : '';
  const exchange = message.match(/token exchange failed \(([45]\d{2})\)/i);
  if (exchange) return `授权码换取令牌失败（HTTP ${exchange[1]}）。请重新发起登录；网页成功不代表凭证已保存。`;
  if (/token exchange response missing fields/i.test(message)) return '授权服务返回的令牌信息不完整，凭证未保存。请重新登录。';
  if (/extract accountId/i.test(message)) return '已获取令牌，但无法读取 ChatGPT 账号标识。凭证未保存，请重新登录或更换连接方式。';
  if (/state mismatch/i.test(message)) return '授权回调与当前登录不匹配。请关闭旧授权页面，重新发起登录。';
  if (/EACCES|EPERM|ENOSPC|EROFS/.test(message)) return '无法保存本机认证配置。请检查应用数据目录的权限和磁盘空间。';
  if (/fetch failed|network|connect timeout/i.test(message) || /^(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)$/.test(code)) {
    return '应用无法连接授权服务，令牌交换未完成。浏览器与应用的网络或代理配置可能不同，请检查后重新登录。';
  }
  return '认证未完成，未能确认凭证已保存。请重新连接。';
}
