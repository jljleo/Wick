import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { z } from 'zod';
import { BROWSER_KEYS, browserActionSchema, peerResultSchema } from '../core/agent-contract.ts';
import type { BrowserAction, PeerAction, PeerResult } from '../core/agent-contract.ts';
import { UserError } from '../storage/domain.ts';

const browserId = Type.String({ minLength: 1, maxLength: 120 });
const tabId = Type.Integer({ minimum: 1 });
const url = Type.String({ minLength: 1, maxLength: 2048 });
const ref = Type.String({ minLength: 1, maxLength: 100 });
const rawObjectSchema = z.record(z.string(), z.unknown()).refine(value => !('name' in value));

export function createBrowserTools(invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>) {
  const browserTool = (
    name: BrowserAction['name'],
    label: string,
    description: string,
    parameters: Parameters<typeof defineTool>[0]['parameters'],
  ) => defineTool({
    name,
    label,
    description,
    parameters,
    execute: async (_id, raw, signal) => {
      signal?.throwIfAborted();
      const fields = rawObjectSchema.parse(raw);
      const action = browserActionSchema.parse({ ...fields, name });
      const result = peerResultSchema.parse(await invoke({ kind: 'browser', action }, signal));
      if (result.kind !== 'browser') throw new UserError('浏览器协作返回类型无效。');
      return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], details: {} };
    },
  });

  return [
    browserTool(
      'list_tabs',
      '列出浏览器标签页',
      '返回当前已连接浏览器的 Browser → Tabs 树（含 browserId、tabId、标题、URL 与是否激活）。操作前可先用它确认目标标签页。',
      Type.Object({}, { additionalProperties: false }),
    ),
    browserTool(
      'open_tab',
      '打开新标签页',
      '在指定浏览器中打开新的 http 或 https 标签页（禁止凭据及非 http/https 协议），返回新 tabId。',
      Type.Object({ browserId, url }, { additionalProperties: false }),
    ),
    browserTool(
      'focus_tab',
      '切换标签页',
      '将指定浏览器中的已有标签页切换并聚焦到前台。',
      Type.Object({ browserId, tabId }, { additionalProperties: false }),
    ),
    browserTool(
      'navigate',
      '跳转网页地址',
      '让指定标签页导航到无凭据的 http 或 https 网址，导航后旧 ref 失效。',
      Type.Object({ browserId, tabId, url }, { additionalProperties: false }),
    ),
    browserTool(
      'observe',
      '观察页面结构',
      '获取指定标签页的标题、URL 与带 ref 标识的无障碍快照；需要记录静态截图证据时传 screenshot: true。每次新对话轮次、页面跳转、切换标签或跟进 openedTab 后，交互前必须先 observe 获取最新 ref，切勿复用旧轮 ref；遇到 STALE_REF 错误时必须重新 observe。',
      Type.Object({ browserId, tabId, screenshot: Type.Optional(Type.Boolean()) }, { additionalProperties: false }),
    ),
    browserTool(
      'click',
      '点击页面元素',
      '按最近一次 observe 返回的 ref 点击页面元素，返回实际点击的视口坐标 (x, y)；若点击触发新建衍生标签页，会附带返回 openedTab（含新 tabId、title、url），下一步优先对 openedTab.tabId 调用 observe 跟进新页。若返回 STALE_REF，请重新 observe。',
      Type.Object({ browserId, tabId, ref }, { additionalProperties: false }),
    ),
    browserTool(
      'fill',
      '填写表单输入框',
      '按最近一次 observe 返回的 ref 填写文本并可选 submit: true 回车提交，返回元素坐标 (x, y)。若返回 STALE_REF，请重新 observe。',
      Type.Object({
        browserId,
        tabId,
        ref,
        text: Type.String({ maxLength: 20000 }),
        submit: Type.Optional(Type.Boolean()),
      }, { additionalProperties: false }),
    ),
    browserTool(
      'press',
      '发送按键',
      '在当前聚焦的标签页发送白名单键盘按键（如 Enter、Tab、Escape、ArrowDown 等）。',
      Type.Object({
        browserId,
        tabId,
        key: Type.Union(BROWSER_KEYS.map(key => Type.Literal(key))),
      }, { additionalProperties: false }),
    ),
    browserTool(
      'scroll',
      '滚动页面',
      '在指定标签页向上（up）或向下（down）滚动视口。',
      Type.Object({
        browserId,
        tabId,
        direction: Type.Union([Type.Literal('up'), Type.Literal('down')]),
      }, { additionalProperties: false }),
    ),
    browserTool(
      'wait_for',
      '等待页面条件',
      '等待指定文本在页面可见（text）或等待固定毫秒数（ms，0–60000）；text 与 ms 必须二选一且不能同时提供。',
      Type.Object({
        browserId,
        tabId,
        text: Type.Optional(Type.String({ minLength: 1, maxLength: 1000 })),
        ms: Type.Optional(Type.Integer({ minimum: 0, maximum: 60000 })),
      }, { additionalProperties: false }),
    ),
  ];
}
