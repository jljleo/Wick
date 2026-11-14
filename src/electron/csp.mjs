export function contentSecurityPolicy(nonce, devOrigin) {
  if (!/^[A-Za-z0-9+/=_-]+$/.test(nonce)) throw new Error('CSP nonce 格式无效。');
  const development = devOrigin ? new URL(devOrigin) : null;
  if (development && (development.protocol !== 'http:'
    || !['localhost', '127.0.0.1', '[::1]'].includes(development.hostname)
    || development.username
    || development.password)) {
    throw new Error('开发 CSP 只允许本机 HTTP 源。');
  }
  return [
    "default-src 'self'",
    `script-src 'self'${development ? ` 'nonce-${nonce}'` : ''}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${development ? `'self' ws://${development.host}` : "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}
