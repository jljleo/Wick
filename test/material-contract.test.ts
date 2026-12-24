import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { materialSourceSchema, materialActionSchema } from '../src/electron/material-contract.ts';

test('资料只能以已有消息、截图证据或外部交办为引用，面板不能更换来源、指定导出路径或控制其他窗口', () => {
  const taskId = randomUUID();
  const source = { kind: 'message', taskId, messageId: randomUUID() };
  assert.equal(materialSourceSchema.safeParse(source).success, true);
  for (const bad of [{ ...source, text: '假报告' }, { ...source, taskId: '../' }, { kind: 'file', path: '/etc' },
    { kind: 'image', taskId, path: '/tmp/b.png' }, { kind: 'codex', dispatchId: randomUUID() }]) {
    assert.equal(materialSourceSchema.safeParse(bad).success, false);
  }
  for (const bad of [{ action: 'read', source }, { action: 'export', revision: 1, path: '/tmp/edit' },
    { action: 'pin', pinned: true, id: 'other' }, { action: 'save', text: '无版本', notes: [] },
    { action: 'rewrite', revision: 1, start: 8, end: 8, style: 'shorten' },
    { action: 'quote', revision: 1, start: 0, end: 20001 }]) {
    assert.equal(materialActionSchema.safeParse(bad).success, false);
  }
});

test('批注区域归一化且不可越过图像，不允许多带指令或附件', () => {
  const region = { x: 0.2, y: 0.1, width: 0.8, height: 0.2 };
  const save = (area: unknown) => materialActionSchema.safeParse({
    action: 'save', revision: 0, notes: [{ body: '这里', region: area }],
  }).success;
  assert.equal(save(region), true);
  for (const area of [{ ...region, width: 0.81 }, { ...region, y: -1 }, { ...region, height: 0 },
    { ...region, html: '<img />' }, { ...region, y: Infinity }]) assert.equal(save(area), false);
});
