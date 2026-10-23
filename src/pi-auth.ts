/** Map SDK failures to fixed messages; SDK response bodies can contain credentials. */
export function authenticationFailure(error: unknown): string {
  const chain: unknown[] = [];
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    chain.push(current);
    current = current instanceof Error ? current.cause : undefined;
  }
  const messages = chain.map(item => item instanceof Error ? item.message : '').filter(Boolean);
  const message = messages.join('\n');
  const codes = chain.flatMap(item => item && typeof item === 'object' && 'code' in item ? [String(item.code)] : []);
  if (/unsupported_country_region_territory/i.test(message)) {
    return 'OpenAI 拒绝了当前应用网络出口（HTTP 403，区域策略限制）。请确认系统代理、VPN 或企业网络的实际出口符合 OpenAI 服务支持范围后重新登录。';
  }
  const exchange = message.match(/(?:token exchange|OAuth token request) failed \(([45]\d{2})\)/i);
  if (exchange) return `授权码换取令牌失败（HTTP ${exchange[1]}）。浏览器成功只代表回调已收到；凭证尚未保存，请重新发起登录。`;
  if (/token (?:exchange )?response (?:missing fields|has invalid (?:access_token|refresh_token|scope|expires_in))/i.test(message)
    || /token response did not contain an ID token/i.test(message)) {
    return '授权服务返回的令牌信息不完整，凭证未保存。请重新登录。';
  }
  if (/grant did not include chatgpt\.tokens\.use\.direct/i.test(message)) {
    return 'ChatGPT 授权未包含模型直连权限，凭证未保存。请确认账号授权范围后重新登录。';
  }
  if (/extract accountId/i.test(message)) return '已获取令牌，但无法读取 ChatGPT 账号标识。凭证未保存，请重新登录或更换连接方式。';
  if (/state mismatch|Missing OAuth state|registration callback did not contain an issued client ID/i.test(message)) {
    return '授权回调与当前登录不匹配或信息不完整。请关闭旧授权页面，重新发起登录。';
  }
  if (/Credential login committed for .*local synchronization failed/i.test(message)) {
    return '凭证已保存，但本地模型状态同步失败。请刷新供应商状态；若仍异常，重启 CodeLead 后再验证模型可用性。';
  }
  if (/Credential store modify failed/i.test(message) || /EACCES|EPERM|ENOSPC|EROFS|ELOCKED/.test(message) || codes.some(code => /^(EACCES|EPERM|ENOSPC|EROFS|ELOCKED)$/.test(code))) {
    return 'OAuth 已完成，但无法保存本机认证配置。请检查应用数据目录权限、磁盘空间，并关闭其他正在修改认证文件的 CodeLead/Pi 进程后重试。';
  }
  if (/fetch failed|network|connect timeout/i.test(message) || codes.some(code => /^(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)$/.test(code))) {
    return '应用无法连接授权服务，令牌交换未完成。浏览器与应用的网络或代理配置可能不同，请检查后重新登录。';
  }
  if (/Login cancelled|Authentication cancelled/i.test(message)) return '认证已取消，账号配置未变更。';
  return '认证未完成，未能确认凭证已保存。请重新连接。';
}
