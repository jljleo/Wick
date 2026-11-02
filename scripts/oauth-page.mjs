// GoalLead OAuth page; installed by install-oauth-page.mjs.

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function renderPage(failed, message, details) {
  const heading = failed ? '授权未完成' : '已收到授权';
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>${heading} · GoalLead</title>
  <style>
    :root { color-scheme: light; --ink: #24352f; --muted: #626b62; --paper: #f7f8f2; --line: #e6e8df; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 32px 24px;
      background: var(--paper); color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    main { width: 100%; max-width: 440px; text-align: center; }
    h1 { margin: 0 0 12px; font-size: 24px; font-weight: 600; line-height: 1.4; }
    p { margin: 0; font-size: 14px; line-height: 1.8; color: var(--muted); }
    .hint { margin-top: 24px; font-size: 12px; }
    details { margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--line); text-align: left; }
    summary { cursor: pointer; font-size: 14px; color: var(--muted); }
    pre { margin: 12px 0 0; font-size: 12px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
    :focus-visible { outline: 2px solid var(--ink); outline-offset: 4px; }
    ::selection { background: #e2e3df; }
  </style>
</head>
<body>
  <main>
    <h1>${heading}</h1>
    <p>${failed ? '请返回 GoalLead 重新发起连接。' : '请返回 GoalLead 查看连接结果。'}</p>
    <p class="hint">你可以关闭此页面。</p>
    ${failed ? `<details><summary>查看错误详情</summary><pre>${escapeHtml(message)}${details ? `\n${escapeHtml(details)}` : ''}</pre></details>` : ''}
  </main>
</body>
</html>`;
}

// Some providers return this page before exchanging or saving credentials.
export function oauthSuccessHtml(_message) { return renderPage(false); }
export function oauthErrorHtml(message, details) { return renderPage(true, message, details); }
