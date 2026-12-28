// Pi 1.12 exposes no page option. Replace only its presentation module on first load.
import * as modules from 'node:module';

function page(title: string, detail: string) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${title} · Wick</title>
<script>history.replaceState(null, '', location.pathname)</script>
<style>
:root{color-scheme:light dark;font:16px Geist,"PingFang SC",system-ui,sans-serif}
body{margin:0;display:grid;place-items:center;min-height:100svh;text-align:center;background:#fafafa;color:#343434}
main{padding:32px}header{display:flex;align-items:center;justify-content:center;gap:8px;font-size:26px;font-weight:700;letter-spacing:-1px}
svg{width:28px;height:28px}h1{margin:32px 0 8px;font-size:20px;font-weight:600}p{margin:0;line-height:1.7;color:#6a6a6a}
@media(prefers-color-scheme:dark){body{background:#202020;color:#dedede}p{color:#b0b0b0}}
</style></head><body><main><header><svg viewBox="0 0 28 28" aria-hidden="true"><path d="M2 12v4m6-10v16m6-20v24m6-20v16m6-10v4" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/></svg>Wick</header>
<h1>${title}</h1><p>${detail}</p></main></body></html>`;
}

export function installOAuthPage(entry: string) {
  const target = new URL('./utils/oauth-page.js', entry).href;
  const hook = modules.registerHooks({ load(url, context, next) {
    if (url !== target) return next(url, context);
    hook.deregister();
    return { format: 'module', shortCircuit: true, source: `
      export { OAUTH_PAGE_STYLE, oauthPageHtml } from ${JSON.stringify(target + '?wick-original')};
      export const oauthSuccessHtml = () => ${JSON.stringify(page('授权成功', '可以关闭此页面，返回 Wick 查看连接状态。'))};
      export const oauthErrorHtml = () => ${JSON.stringify(page('授权未完成', '请返回 Wick 重新登录。'))};
    ` };
  } });
}
