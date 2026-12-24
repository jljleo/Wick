import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { materialActionSchema, type MaterialAction, type MaterialResult, type MaterialView } from '../../src/electron/material-contract.ts';
import { IslandMaterials } from '../../src/renderer/companion/IslandMaterials.tsx';
import { MaterialPanel } from '../../src/renderer/material/MaterialPanel.tsx';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

const layout = { theme: 'light' as const, reduceMotion: false, count: 2, pinned: false, focused: false };
const draft: MaterialView = {
  ...layout, title: '周报', origin: '研发', original: '原文', text: '当前草稿', editable: true,
  kept: false, revision: 2, notes: [], history: [],
};
let uninstall: () => void;
afterEach(() => {
  uninstall?.();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme');
});

function open(view = draft, reply: (input: MaterialAction) => Promise<MaterialResult> = async () => ({})) {
  const bridge = new FakeWickBridge();
  uninstall = bridge.installAsWindowGlobal();
  const invoke = vi.spyOn(bridge, 'materialPanel').mockImplementation(async input => {
    materialActionSchema.parse(input);
    return input.action === 'read' ? { view } : reply(input);
  });
  render(<StrictMode><MaterialPanel /></StrictMode>);
  return { bridge, invoke };
}

function say(bridge: FakeWickBridge, command: 'shorten' | 'undo' | 'alternative' | 'quote') {
  const captureId = crypto.randomUUID();
  bridge.emitCompanionEvent({ kind: 'material-capture', captureId });
  bridge.emitCompanionEvent({ kind: 'material-command', command, captureId });
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const edit = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
function select(element: HTMLElement, start: number, end: number) {
  fireEvent.select(element, { target: { selectionStart: start, selectionEnd: end } });
}

test('自动保存串行使用最新版本，迟到响应不覆盖输入或布局，宿主关闭等最后一笔', async () => {
  const first = Promise.withResolvers<MaterialResult>();
  const last = Promise.withResolvers<MaterialResult>();
  const { bridge, invoke } = open(draft, async input => input.action !== 'save' ? {} : input.revision === 2 ? first.promise : last.promise);
  const editor = await screen.findByLabelText('草稿');
  edit(editor, '第一版');
  await waitFor(() => expect(invoke).toHaveBeenCalledWith({ action: 'save', revision: 2, text: '第一版', notes: [] }));
  edit(editor, '定稿');
  act(() => {
    bridge.emitCompanionEvent({ kind: 'material-layout', layout: { ...layout, theme: 'dark', pinned: true, reduceMotion: true } });
    bridge.emitCompanionEvent({ kind: 'material-close' });
  });
  expect(invoke).not.toHaveBeenCalledWith({ action: 'close' });
  await act(async () => first.resolve({ view: { ...draft, revision: 3, text: '第一版' } }));
  expect(editor).toHaveValue('定稿');
  expect(document.documentElement.dataset).toMatchObject({ theme: 'dark', reduceMotion: 'true' });
  expect(screen.getByLabelText('取消置顶')).toBeInTheDocument();
  expect(invoke).toHaveBeenLastCalledWith({ action: 'save', revision: 3, text: '定稿', notes: [] });
  await act(async () => last.resolve({ view: { ...draft, revision: 4, text: '定稿' } }));
  expect(invoke).toHaveBeenLastCalledWith({ action: 'close' });
  expect(invoke.mock.calls.filter(([action]) => action.action === 'save')).toHaveLength(2);
});

test('中文组合中 Esc 无效，关闭等待输入结束，保存失败可复制和重试', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
  const { bridge, invoke } = open(draft, async () => ({ view: { ...draft, text: '你好', revision: 3 } }));
  const editor = await screen.findByLabelText('草稿');
  invoke.mockRejectedValueOnce(new Error('版本冲突'));
  fireEvent.compositionStart(editor);
  edit(editor, 'ni');
  fireEvent.keyDown(editor, { key: 'Escape' });
  act(() => bridge.emitCompanionEvent({ kind: 'material-close' }));
  expect(invoke.mock.calls.every(([a]) => a.action === 'read')).toBe(true);
  edit(editor, '你好');
  fireEvent.compositionEnd(editor);
  expect(await screen.findByRole('alert')).toHaveTextContent('版本冲突');
  expect(invoke).not.toHaveBeenCalledWith({ action: 'close' });
  expect(editor).toHaveValue('你好');
  click('复制');
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('你好'));
  click('重试保存');
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'save', revision: 2, notes: [], text: '你好' }));
  await screen.findByText('已保存');
});

test('原文只读，选区批注不写正文，引用只带选区和版本', async () => {
  const view = { ...draft, editable: false, original: '看<img>这里', text: '' };
  const { invoke } = open(view, async input => input.action === 'save' ? { view: { ...view, revision: 3, notes: input.notes } } : {});
  const source = await screen.findByLabelText('原文');
  expect(source).toHaveAttribute('readonly');
  expect(source).toHaveValue(view.original);
  expect(screen.queryByRole('img')).toBeNull();
  select(source, 1, 6);
  click('引用到灵动岛');
  await waitFor(() => expect(invoke).toHaveBeenCalledWith({ action: 'quote', revision: 2, start: 1, end: 6 }));
  select(source, 1, 6);
  click('批注');
  edit(screen.getByLabelText('批注内容'), '核实');
  click('添加批注');
  await waitFor(() => expect(invoke).toHaveBeenCalledWith({ action: 'save', revision: 2, notes: [{ quote: '<img>', body: '核实' }] }));
});

test('选区替代基于已刷新的稿件，Esc 放弃，采纳仅替换所选范围', async () => {
  const { invoke, bridge } = open(draft, async input => {
    if (input.action === 'rewrite') return { candidate: '<另写>' };
    if (input.action === 'save') return { view: { ...draft, text: input.text!, revision: input.revision + 1 } };
    return {};
  });
  const editor = await screen.findByLabelText('草稿');
  edit(editor, '这是一段草稿。');
  select(editor, 2, 6);
  act(() => say(bridge, 'alternative'));
  await screen.findByText('<另写>');
  expect(invoke).toHaveBeenLastCalledWith({ action: 'rewrite', style: 'alternative', start: 2, end: 6, revision: 3 });
  expect(editor).toHaveValue('这是一段草稿。');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByText('<另写>')).toBeNull();
  select(editor, 2, 6);
  click('换种写法');
  await screen.findByText('<另写>');
  click('采纳');
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'save', revision: 3, text: '这是<另写>。', notes: [] }));
  expect(editor).toHaveValue('这是<另写>。');
});

test('图片可反向框选，归一化边界并保存区域批注，不生成文本框', async () => {
  const view = { ...draft, editable: false, original: '', text: '', image: 'data:image/png;base64,iVBORw0KGgo=' };
  const { invoke } = open(view, async input => input.action === 'save' ? { view: { ...view, notes: input.notes, revision: 3 } } : {});
  const image = await screen.findByRole('img', { name: '周报' });
  expect(screen.queryByRole('textbox')).toBeNull();
  vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 30, 200, 100));
  fireEvent.pointerDown(image, { pointerId: 1, button: 0, clientX: 170, clientY: 80 });
  fireEvent.pointerUp(image, { pointerId: 1, button: 0, clientX: 70, clientY: 10 });
  click('批注');
  edit(screen.getByLabelText('批注内容'), '重点');
  click('添加批注');
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({
    action: 'save', revision: 2, notes: [{ region: { x: 0.25, y: 0, width: 0.5, height: 0.5 }, body: '重点' }],
  }));
  click('查看批注 1');
  expect(await screen.findByText('重点')).toBeVisible();
});

test('改短直接更新，撤销只恢复正文，历史可预览、恢复', async () => {
  const original = { ...draft, notes: [{ body: '保留' }] };
  const entry = { at: '2026-12-18T12:00:00Z', version: 2, text: draft.text };
  const changed = { ...original, text: '草稿', revision: 3, history: [entry, { ...entry, version: 1, text: '旧版' }] };
  const { invoke, bridge } = open(original, async input => {
    if (input.action === 'rewrite') return { view: changed };
    if (input.action === 'restore') return { view: { ...changed, revision: input.revision + 1, text: input.version === 2 ? draft.text : '旧版' } };
    return {};
  });
  const editor = await screen.findByLabelText('草稿');
  select(editor, 0, 4);
  click('改短');
  await waitFor(() => expect(editor).toHaveValue('草稿'));
  act(() => say(bridge, 'undo'));
  await waitFor(() => expect(editor).toHaveValue(draft.text));
  expect(invoke).toHaveBeenLastCalledWith({ action: 'restore', revision: 3, version: 2 });
  click('更多操作');
  click('历史版本');
  fireEvent.change(await screen.findByLabelText('历史版本'), { target: { value: '1' } });
  expect(screen.getByLabelText('历史正文')).toHaveValue('旧版');
  expect(screen.getByLabelText('历史正文')).toHaveAttribute('readonly');
  click('恢复正文');
  await waitFor(() => expect(screen.getByLabelText('草稿')).toHaveValue('旧版'));
  expect(invoke).toHaveBeenLastCalledWith({ action: 'restore', revision: 4, version: 1 });
  click('查看批注 1');
  expect(await screen.findByText('保留')).toBeVisible();
});

test('未选择时不改写，改写中锁定正文，关闭不等模型，迟到候选不展示', async () => {
  const pending = Promise.withResolvers<MaterialResult>();
  const { invoke, bridge } = open(draft, async input => input.action === 'rewrite' ? pending.promise : {});
  const editor = await screen.findByLabelText('草稿');
  act(() => say(bridge, 'alternative'));
  expect(invoke).toHaveBeenLastCalledWith({ action: 'read' });
  select(editor, 0, 2);
  click('换种写法');
  await waitFor(() => expect(invoke).toHaveBeenCalledWith({ action: 'rewrite', style: 'alternative', start: 0, end: 2, revision: 2 }));
  expect(editor).toHaveAttribute('readonly');
  click('关闭');
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'close' }));
  await act(async () => pending.resolve({ candidate: '过期' }));
  expect(screen.queryByText('过期')).toBeNull();
});

test('先保存再看历史，避免已选历史版本和当前稿在保存时串用', async () => {
  const entry = { at: '2026-12-18T12:00:00Z', version: 1, text: '旧版' };
  const view = { ...draft, history: [entry] };
  const pending = Promise.withResolvers<MaterialResult>();
  const { invoke } = open(view, async () => pending.promise);
  const editor = await screen.findByLabelText('草稿');
  edit(editor, '修改中');
  click('更多操作');
  click('历史版本');
  expect(screen.queryByLabelText('历史正文')).toBeNull();
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'save', revision: 2, text: '修改中', notes: [] }));
  await act(async () => pending.resolve({ view: { ...view, text: '修改中', revision: 3 } }));
  expect(screen.getByLabelText('历史正文')).toHaveValue('旧版');
  click('返回当前稿');
  expect(screen.getByLabelText('草稿')).toHaveValue('修改中');
});

test('只读资料不展示另存与历史入口，专注时 Esc 只退出专注', async () => {
  const { invoke } = open({ ...draft, editable: false, focused: true });
  await screen.findByLabelText('原文');
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'focus', enabled: false }));
  expect(invoke).not.toHaveBeenCalledWith({ action: 'close' });
  click('更多操作');
  expect(screen.getByText('并排展示')).toBeVisible();
  expect(screen.queryByText('另存为…')).toBeNull();
  expect(screen.queryByText('历史版本')).toBeNull();
});

test('另存、保留和撤下使用已确认版本，布局和来源操作仅传当前窗口的意图', async () => {
  const { invoke } = open(draft, async input => {
    if (input.action === 'save') return { view: { ...draft, revision: 3, text: input.text! } };
    if (input.action === 'keep') return { view: { ...draft, text: '更新', kept: input.kept, revision: input.revision + 1 } };
    if (input.action === 'export') return { notice: '已另存为文件' };
    return {};
  });
  edit(await screen.findByLabelText('草稿'), '更新');
  click('更多操作');
  click('另存为…');
  await screen.findByText('已另存为文件');
  expect(invoke).toHaveBeenLastCalledWith({ action: 'export', revision: 3 });
  click('保留为成果');
  await screen.findByLabelText('从成果撤下');
  expect(invoke).toHaveBeenLastCalledWith({ action: 'keep', revision: 3, kept: true });
  click('从成果撤下');
  await screen.findByLabelText('保留为成果');
  expect(invoke).toHaveBeenLastCalledWith({ action: 'keep', revision: 4, kept: false });
  click('置顶');
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'pin', pinned: true }));
  click('更多操作');
  click('并排展示');
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'arrange' }));
  click('回到来源');
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'source' }));
});

test('回到来源等待保存时失焦再切回，仍保存改动但不再跳转', async () => {
  const saved = Promise.withResolvers<MaterialResult>();
  const { invoke } = open(draft, async input => input.action === 'save' ? saved.promise : {});
  edit(await screen.findByLabelText('草稿'), '新版本');
  click('回到来源');
  await waitFor(() => expect(invoke).toHaveBeenCalledWith({ action: 'save', revision: 2, text: '新版本', notes: [] }));
  fireEvent.blur(window);
  fireEvent.focus(window);
  await act(async () => saved.resolve({ view: { ...draft, revision: 3, text: '新版本' } }));
  expect(invoke).not.toHaveBeenCalledWith({ action: 'source' });
  expect(screen.getByText('资料窗口已切换，请重新选择。')).toBeVisible();
  expect(screen.getByLabelText('草稿')).toHaveValue('新版本');
});

test('关闭时组合结束的最终字符串在最后一次 change 前已经写入输入框', async () => {
  const { bridge, invoke } = open(draft, async () => ({ view: { ...draft, text: '夏', revision: 3 } }));
  const editor = await screen.findByLabelText('草稿');
  fireEvent.compositionStart(editor);
  edit(editor, 'xia');
  act(() => bridge.emitCompanionEvent({ kind: 'material-close' }));
  fireEvent.compositionEnd(editor, { target: { value: '夏' } });
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'close' }));
  expect(invoke).toHaveBeenCalledWith({ action: 'save', revision: 2, text: '夏', notes: [] });
});

test('撤销刚保存的编辑不跳过上一稿，批注选择不能被用来改写正文', async () => {
  const old = { at: '2026-12-18T12:00:00Z', version: 1, text: '旧稿' };
  const { invoke, bridge } = open({ ...draft, history: [old] }, async input => {
    if (input.action === 'save') return { view: { ...draft, revision: 3, text: input.text!, history: [{ ...old, version: 2, text: draft.text }, old] } };
    return { view: { ...draft, revision: 4 } };
  });
  const editor = await screen.findByLabelText('草稿');
  edit(editor, '刚输入的稿子');
  act(() => say(bridge, 'undo'));
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'restore', revision: 3, version: 2 }));
  expect(editor).toHaveValue(draft.text);
  select(editor, 0, 2);
  click('批注');
  edit(screen.getByLabelText('批注内容'), '不要盖掉');
  const before = invoke.mock.calls.length;
  act(() => {
    say(bridge, 'shorten');
    bridge.emitCompanionEvent({ kind: 'material-close' });
  });
  expect(screen.getByRole('alert')).toHaveTextContent('请先添加或取消批注');
  expect(invoke.mock.calls[before - 1]).toEqual([{ action: 'restore', revision: 3, version: 2 }]);
  expect(invoke.mock.calls.slice(before)).toEqual([[{ action: 'stay' }]]);
  expect(screen.getByLabelText('批注内容')).toHaveValue('不要盖掉');
});

test('在用户取消选区后不能沿用上次的选区，CRLF 原文使用宿主偏移', async () => {
  const { invoke, bridge } = open({ ...draft, editable: false, original: '首行\r\n下一行' });
  const source = await screen.findByLabelText('原文');
  select(source, 3, 6);
  act(() => say(bridge, 'quote'));
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith({ action: 'quote', revision: 2, start: 4, end: 7 }));
  select(source, 1, 1);
  act(() => say(bridge, 'quote'));
  expect(screen.getByRole('alert')).toHaveTextContent('请先选中正文');
  expect(invoke.mock.calls.filter(([a]) => a.action === 'quote')).toHaveLength(1);
});

test('历史预览选区不会延续到当前稿工具栏', async () => {
  const entry = { at: '2026-12-18T12:00:00Z', version: 1, text: '旧稿' };
  open({ ...draft, history: [entry] });
  await screen.findByLabelText('草稿');
  click('更多操作');
  click('历史版本');
  select(await screen.findByLabelText('历史正文'), 0, 2);
  click('返回当前稿');
  expect(screen.queryByLabelText('引用到灵动岛')).toBeNull();
});

test('按键时只冻结本窗选区，迟到、重复、改选、改稿、输入法组字期间都不得悄悄改写', async () => {
  const { bridge, invoke } = open();
  const editor = await screen.findByLabelText('草稿');
  const capture = (captureId: string) => act(() => bridge.emitCompanionEvent({ kind: 'material-capture', captureId }));
  const shorten = (captureId: string) => act(() => bridge.emitCompanionEvent({ kind: 'material-command', captureId, command: 'shorten' }));
  select(editor, 0, 2);
  capture('first');
  select(editor, 1, 3);
  shorten('first');
  expect(screen.getByRole('alert')).toHaveTextContent('重新选中');
  capture('second');
  edit(editor, '另一份文稿');
  select(editor, 1, 3);
  shorten('second');
  fireEvent.compositionStart(editor);
  capture('third');
  fireEvent.compositionEnd(editor);
  shorten('third');
  capture('fourth');
  capture('fifth');
  shorten('fourth');
  expect(invoke.mock.calls.filter(([input]) => input.action === 'rewrite')).toHaveLength(0);
});

test('保留列表响应撤权同步，隐藏预览并丢弃旧请求迟到的摘要', async () => {
  const bridge = new FakeWickBridge();
  uninstall = bridge.installAsWindowGlobal();
  const source = { kind: 'message' as const, taskId: crypto.randomUUID(), messageId: crypto.randomUUID() };
  const entries = [{ title: '私密摘要', origin: 'Wick', preview: '已保留', updatedAt: '', kept: true, open: false, source }];
  const pending = Promise.withResolvers<typeof entries>();
  const list = vi.spyOn(bridge, 'listMaterials').mockResolvedValueOnce(entries)
    .mockReturnValueOnce(pending.promise).mockResolvedValue([]);
  render(<IslandMaterials />);
  await screen.findByText('私密摘要');
  act(() => bridge.emitCompanionEvent({ kind: 'material-library' }));
  act(() => bridge.emitCompanionEvent({ kind: 'sync', scope: 'workspace' }));
  await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
  await act(async () => pending.resolve(entries));
  expect(screen.queryByText('私密摘要')).toBeNull();
});

test('置顶进行时不能清空批注，关闭被未提交批注阻止时向宿主报告', async () => {
  const pin = Promise.withResolvers<MaterialResult>();
  const { invoke, bridge } = open(draft, async action => action.action === 'pin' ? pin.promise : {});
  await screen.findByLabelText('草稿');
  click('批注');
  edit(screen.getByLabelText('批注内容'), '新的草稿');
  click('置顶');
  expect(screen.getByRole('button', { name: '添加批注' })).toBeDisabled();
  await act(async () => pin.resolve({}));
  expect(screen.getByLabelText('批注内容')).toHaveValue('新的草稿');
  act(() => bridge.emitCompanionEvent({ kind: 'material-close' }));
  expect(invoke).toHaveBeenCalledWith({ action: 'stay' });
  expect(invoke).not.toHaveBeenCalledWith({ action: 'close' });
});

test('保存冲突时保留复制和重试，只有明确确认后才放弃本窗的未保存修改并重载', async () => {
  const { invoke } = open(draft, async action => {
    if (action.action === 'save') throw Error('版本冲突');
    return {};
  });
  const editor = await screen.findByLabelText('草稿');
  edit(editor, '我刚写的');
  click('关闭');
  await screen.findByText(/版本冲突/);
  expect(invoke).not.toHaveBeenCalledWith({ action: 'close' });
  click('重新载入');
  expect(editor).toHaveValue('我刚写的');
  click('继续编辑');
  expect(editor).toHaveValue('我刚写的');
  click('重新载入');
  click('放弃修改并载入');
  await waitFor(() => expect(editor).toHaveValue(draft.text));
  expect(screen.queryByText(/版本冲突/)).toBeNull();
  click('关闭');
  await waitFor(() => expect(invoke).toHaveBeenCalledWith({ action: 'close' }));
});

test('读写都失败时仍能明确放弃本地修改并关闭，普通关闭不能绕过保存', async () => {
  const { invoke } = open(draft, async action => {
    if (action.action === 'save') throw Error('无法写入');
    return {};
  });
  edit(await screen.findByLabelText('草稿'), '最后输入');
  click('关闭');
  await screen.findByText(/无法写入/);
  expect(invoke).not.toHaveBeenCalledWith({ action: 'close' });
  click('重新载入');
  invoke.mockRejectedValueOnce(new Error('无法读取'));
  click('放弃修改并载入');
  await screen.findByText(/无法读取/);
  expect(screen.getByLabelText('草稿')).toHaveValue('最后输入');
  click('放弃修改并关闭');
  await waitFor(() => expect(invoke).toHaveBeenCalledWith({ action: 'close' }));
});
