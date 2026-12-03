# 17: 安全代码语法高亮

**What to build:** Markdown fenced code 在深浅主题中显示克制的语法高亮，复制仍取得完整源代码，模型内容不能借高亮注入原始 HTML、脚本或不安全链接。

**Blocked by:** 10 — 语义令牌扩展与核心控件迁移.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有 SafeMarkdown、SafeMarkdown 测试、package.json 与 package-lock.json；复用 10 的语法色令牌和现有 CodeBlock。不得修改 CSP、openExternalUrl 白名单或引入第二套 Markdown 渲染器。

**Canonical contracts (when shared across tickets):** 新增直接依赖 rehype-highlight；不得直接导入 Pi 间接拥有的 highlight.js@10.7.3。ReactMarkdown 继续 skipHtml、remarkGfm 和 HTTP(S) urlTransform。高亮只转换已解析代码文本的 HAST，不启用 rehype-raw。

- [ ] typescript/javascript 等已知 fenced language 显示可辨认的语法 token；未知语言回退为普通代码且不报错。
- [ ] 深浅主题 token 颜色可读，代码块横向滚动、复制按钮和 12/14 档字号保持。
- [ ] 高亮后的复制文本与原始 fenced code 完全一致，包括嵌套 token、空白和换行。
- [ ] 原始 HTML/script、onerror 等内容不执行、不注入元素；非 HTTP(S) 链接不变成可打开地址。
- [ ] 严格 nonce CSP 下无内联脚本/样式依赖，生产构建无新增 CSP 放宽。
- [ ] 未配置语言、空代码、超长代码和复制失败回退不崩溃。
- [ ] Verification commands pass: `npm run check && npm run test:ui && npm run build`.
