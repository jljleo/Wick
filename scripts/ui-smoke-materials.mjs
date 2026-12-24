import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';

const byButton = (page, name) => page.getByRole('button', { name, exact: true });
const state = page => page.evaluate(() => window.wick.materialPanel({ action: 'read' }).then(result => result.view));

async function panelReady(page, context) {
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => context.pageErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') context.consoleErrors.push(message.text()); });
  await page.locator('.material-panel header').waitFor();
  assert.deepEqual(await page.evaluate(() => Object.keys(window.wick).sort()),
    ['cspNonce', 'initialTheme', 'materialPanel', 'onCompanionEvent'], '资料窗只暴露当前资料的桥接能力');
  return page;
}

async function nativeWindow(app, page, change) {
  const handle = await app.browserWindow(page);
  try {
    return await handle.evaluate((win, patch) => {
      if (patch) win.setBounds(patch);
      return {
        bounds: win.getBounds(), pinned: win.isAlwaysOnTop(), focused: win.isFocused(),
        allSpaces: win.isVisibleOnAllWorkspaces(), visible: win.isVisible(),
      };
    }, change);
  } finally { await handle.dispose(); }
}

async function closePanel(page) {
  const done = page.waitForEvent('close');
  await byButton(page, '关闭').click();
  await done;
}

async function openPanel(app, task, context) {
  const opened = app.waitForEvent('window', { timeout: 7000 });
  await task();
  const panel = await opened;
  await panel.waitForURL('**/*?window=material');
  return panelReady(panel, context);
}

async function select(page, label, start, end) {
  await page.bringToFront();
  const editor = page.getByLabel(label, { exact: true });
  await editor.click();
  await editor.press('Meta+a');
  if (await editor.evaluate(node => node.readOnly)) {
    assert.deepEqual(await editor.evaluate(node => [node.selectionStart, node.selectionEnd]), [0, (await editor.inputValue()).length]);
    const bounds = await editor.boundingBox();
    const size = await editor.evaluate(node => parseFloat(getComputedStyle(node).fontSize));
    await editor.click();
    await page.mouse.move(bounds.x + end * size, bounds.y + 18);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 2 + start * size, bounds.y + 18, { steps: 10 });
    await page.mouse.up();
  } else {
    await editor.press('ArrowLeft');
    for (let i = 0; i < start; i++) await editor.press('ArrowRight');
    for (let i = start; i < end; i++) await editor.press('Shift+ArrowRight');
  }
  const selected = await editor.evaluate(node => {
    const css = getComputedStyle(node);
    return { sel: [node.selectionStart, node.selectionEnd], active: document.activeElement === node, focused: document.hasFocus(),
      select: css.userSelect, drag: css.getPropertyValue('-webkit-app-region'), node: node.outerHTML.slice(0, 120) };
  });
  assert.deepEqual(selected.sel, [start, end], JSON.stringify(selected));
  await byButton(page, '引用到灵动岛').waitFor();
}

export async function smokeMaterials(context) {
  const { app, main, companion, theme, shots, outDir, workRoot, taskId, reportId } = context;
  companion.setDefaultTimeout(6000);
  const capture = async (page, name) => {
    const path = join(outDir, 'materials-' + name + '-' + theme + '.png');
    await page.screenshot({ path, animations: 'disabled' });
    shots.push(path);
  };
  const detail = await main.evaluate(taskId => window.wick.getTask({ taskId }), reportId);
  const source = { kind: 'message', taskId: reportId, messageId: detail.messages.at(-1).id };
  const reference = { ...source, messageId: detail.messages[0].id };
  const original = detail.messages.at(-1).text;
  const open = input => companion.evaluate(item => window.wick.openMaterial(item), input);
  const first = await openPanel(app, () => Promise.all([open(source), open(source)]), context);
  assert.equal(app.windows().filter(page => page.url().includes('window=material')).length, 1);
  const initial = await nativeWindow(app, first);
  assert.equal(initial.focused, false, '被动打开不能抢焦点');
  assert.equal(initial.visible, true);
  assert.equal(initial.allSpaces, false, '资料只在当前桌面显示');
  assert.equal((await state(first)).theme, theme);
  await open(source);
  assert.equal(app.windows().filter(page => page.url().includes('window=material')).length, 1);
  const editor = first.getByLabel('草稿', { exact: true });
  assert.equal(await editor.inputValue(), original);
  assert.equal(await first.locator('header').evaluate(node => getComputedStyle(node).getPropertyValue('-webkit-app-region')), 'drag');
  await capture(first, 'report');
  const edited = '手动修改 · ' + theme + '\n\n' + original;
  await editor.fill(edited);
  await byButton(first, '置顶').click();
  await byButton(first, '取消置顶').waitFor();
  assert.equal((await nativeWindow(app, first)).pinned, true);
  assert.equal((await state(first)).text, edited);
  const second = await openPanel(app, () => open(reference), context);
  const originalField = second.getByLabel('原文', { exact: true });
  assert.ok(await originalField.evaluate(node => node.readOnly));
  assert.equal((await state(second)).editable, false);
  await capture(second, 'source');
  const menu = async name => {
    await byButton(first, '更多操作').click();
    await first.getByText(name, { exact: true }).click();
  };
  await menu('并排展示');
  await first.waitForTimeout(100);
  const a = (await nativeWindow(app, first)).bounds;
  const b = (await nativeWindow(app, second)).bounds;
  assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x, JSON.stringify({ a, b }));
  await nativeWindow(app, first, { ...initial.bounds, width: 340, height: 300 });
  await capture(first, 'compact');
  assert.equal(await first.evaluate(() => document.body.scrollWidth > window.innerWidth), false);
  const before = (await nativeWindow(app, first)).bounds;
  await menu('专注阅读');
  await byButton(first.locator('.material-meta'), '退出专注').waitFor();
  assert.equal((await state(second)).focused, true);
  await capture(first, 'focus');
  await first.keyboard.press('Escape');
  await byButton(first.locator('.material-meta'), '退出专注').waitFor({ state: 'hidden' });
  assert.deepEqual((await nativeWindow(app, first)).bounds, before);
  await nativeWindow(app, first, initial.bounds);
  await menu('历史版本');
  assert.equal(await first.getByLabel('历史正文').inputValue(), original);
  await capture(first, 'history');
  await byButton(first, '恢复正文').click();
  await first.waitForFunction(text => document.querySelector('textarea')?.value === text, original);
  await byButton(first, '撤销').click();
  await first.waitForFunction(text => document.querySelector('textarea')?.value === text, edited);
  await select(first, '草稿', 0, 4);
  await byButton(first, '批注').click();
  await first.getByLabel('批注内容').fill('保留这一句');
  await capture(first, 'annotate');
  await byButton(first, '添加批注').click();
  await first.waitForFunction(async () => (await window.wick.materialPanel({ action: 'read' })).view.notes.length === 1);
  const output = join(workRoot, '草稿-' + theme + '.md');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, output);
  await menu('另存为…');
  await first.getByText('已另存为文件').waitFor();
  assert.equal(await readFile(output, 'utf8'), edited);
  await menu('另存为…');
  await first.getByText(/文件已存在/).waitFor();
  assert.equal(await readFile(output, 'utf8'), edited);
  await byButton(first, '知道了').click();
  // A synthetic Playwright click can reach a background page without activating the native window.
  const activate = async page => {
    const handle = await app.browserWindow(page);
    try { await handle.evaluate(win => win.focus()); }
    finally { await handle.dispose(); }
    await page.waitForFunction(() => document.hasFocus());
    assert.equal((await nativeWindow(app, page)).focused, true);
  };
  await activate(first);
  assert.equal((await nativeWindow(app, second)).focused, false);
  assert.deepEqual(await second.evaluate(() => window.wick.materialPanel({ action: 'source' })),
    { notice: '资料窗口已切换，请重新选择。' });
  await activate(second);
  await select(second, '原文', 0, 4);
  if ((await companion.evaluate(() => window.wick.getCompanionState())).desktopControl) {
    await byButton(second, '引用到灵动岛').click();
    await second.getByRole('alert').waitFor();
    assert.equal((await companion.evaluate(() => window.wick.getCompanionState())).surface, 'desktop_control');
    await companion.evaluate(() => window.wick.stopDesktopControl());
    await byButton(second, '知道了').click();
    await activate(second);
  }
  await byButton(second, '引用到灵动岛').click();
  await companion.waitForFunction(() => {
    const draft = document.querySelector('[data-testid=companion-command-input]');
    return draft instanceof HTMLTextAreaElement && draft.value.includes('引用《');
  });
  await capture(companion, 'quote');
  await companion.getByTestId('companion-command-input').fill('');
  await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' }));
  await closePanel(second);

  const chat = async id => {
    const { task } = await main.evaluate(taskId => window.wick.getTask({ taskId }), id);
    await companion.evaluate(taskId => window.wick.setCompanionSurface({
      action: 'open_drawer', tab: 'chat', taskId, focus: true,
    }), id);
    const label = '继续追问：' + task.title;
    const input = companion.getByLabel(label, { exact: true });
    await input.waitFor();
    return { label, input };
  };
  const field = await chat(taskId);
  await field.input.fill('只给登录任务，保留截图');
  await context.pasteImages(companion, field.label, [{ name: '登录.png', type: 'image/png', base64: context.chart }]);
  const chip = byButton(companion, '预览图片 登录.png');
  await chip.waitFor();
  await companion.evaluate(() => window.wick.setCompanionSurface({
    action: 'open_drawer', tab: 'chat', taskId: crypto.randomUUID(), focus: true,
  }));
  await companion.getByText('暂时找不到这项任务，请重新选择目标。').waitFor();
  assert.equal(await companion.getByTestId('companion-command-input').count(), 0);
  assert.equal(await chip.count(), 0);
  await capture(companion, 'missing-target');
  const reportField = await chat(reportId);
  assert.equal(await reportField.input.inputValue(), '');
  assert.equal(await chip.count(), 0, '周报不能看到另一个任务的图片');
  await reportField.input.fill('只给这份周报');
  await capture(companion, 'report-draft');
  await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' }));
  await chat(taskId);
  await chip.waitFor();
  assert.equal(await field.input.inputValue(), '只给登录任务，保留截图');
  await capture(companion, 'login-draft');
  await byButton(companion, '移除图片 登录.png').click();
  await chip.waitFor({ state: 'detached' });
  await field.input.fill('');
  await chat(reportId);
  assert.equal(await reportField.input.inputValue(), '只给这份周报');
  await reportField.input.fill('');
  await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' }));

  await companion.evaluate(taskId => window.wick.setCompanionSurface({ action: 'open_preview', taskId, focus: true }), taskId);
  await companion.getByRole('img', { name: '任务截图' }).first().click();
  const image = await openPanel(app, () => byButton(companion, '将图片放到桌面').click(), context);
  const box = await image.locator('.material-reader img').boundingBox();
  assert.ok(box?.width > 100);
  const regions = (await state(image)).notes.filter(note => note.region).length;
  const x = regions === 0 ? 0.12 : 0.56;
  await image.mouse.move(box.x + box.width * x, box.y + box.height * 0.22);
  await image.mouse.down();
  await image.mouse.move(box.x + box.width * (x + 0.32), box.y + box.height * 0.85, { steps: 8 });
  await image.mouse.up();
  await byButton(image, '批注').click();
  await image.getByLabel('批注内容').fill('核对这组数据');
  await byButton(image, '添加批注').click();
  await image.waitForFunction(async previous => (await window.wick.materialPanel({ action: 'read' }))
    .view.notes.filter(note => note.region).length === previous + 1, regions);
  await capture(image, 'image');
  await closePanel(image);
  await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'materials', focus: true }));
  const search = companion.getByRole('searchbox', { name: '搜索资料' });
  await search.fill('保留这一句');
  const entry = companion.getByRole('button', { name: /手动修改/ });
  await entry.waitFor();
  await capture(companion, 'library');
  await editor.fill(edited + '\n关闭前最后一行');
  await closePanel(first);
  const reopened = await openPanel(app, () => entry.click(), context);
  assert.equal((await state(reopened)).text, edited + '\n关闭前最后一行');
  const area = reopened.getByLabel('草稿', { exact: true });
  await byButton(reopened, '批注').click();
  await reopened.getByLabel('批注内容').fill('这条批注尚未提交');
  await assert.rejects(main.evaluate(taskId => window.wick.archiveTask({ taskId, archived: true }), reportId), /未保存/);
  assert.equal(await reopened.getByLabel('批注内容').inputValue(), '这条批注尚未提交');
  await byButton(reopened, '取消').click();
  const elsewhere = edited + '\n另一处已保存的修改';
  await reopened.evaluate(async text => {
    const { view } = await window.wick.materialPanel({ action: 'read' });
    await window.wick.materialPanel({ action: 'save', text, revision: view.revision, notes: view.notes });
  }, elsewhere);
  await area.fill('保留我写的文字');
  await byButton(reopened, '关闭').click();
  await byButton(reopened, '重新载入').click();
  assert.equal(await area.inputValue(), '保留我写的文字');
  await capture(reopened, 'conflict');
  await byButton(reopened, '放弃修改并载入').click();
  await reopened.getByText('已重新载入').waitFor();
  assert.equal(await area.inputValue(), elsewhere);
  const finalDraft = edited + '\n归档前最后一笔';
  await area.fill(finalDraft);
  await Promise.all([reopened.waitForEvent('close', { timeout: 3000 }),
    main.evaluate(taskId => window.wick.archiveTask({ taskId, archived: true }), reportId)]);
  assert.equal((await companion.evaluate(() => window.wick.listMaterials({ query: '保留这一句' }))).length, 0);
  await main.evaluate(taskId => window.wick.archiveTask({ taskId, archived: false }), reportId);
  const restored = await openPanel(app, () => open(source), context);
  assert.equal((await state(restored)).text, finalDraft);
  await closePanel(restored);
  await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'materials', focus: true }));
  await search.fill('归档前最后一笔');
  await entry.waitFor();
  await main.evaluate(taskId => window.wick.deleteTask({ taskId }), reportId);
  await entry.waitFor({ state: 'detached' });
}

export async function smokeMaterialRestart(context, restart) {
  const { taskId, companion, app, shots, outDir } = context;
  const detail = await companion.evaluate(id => window.wick.getTask({ taskId: id }), taskId);
  const original = detail.messages.at(-1);
  const source = { kind: 'message', taskId, messageId: original.id };
  const panel = await openPanel(app, () => companion.evaluate(row => window.wick.openMaterial(row), source), context);
  const finalText = '交接前最后一笔\n重启后核对桌面资料的内容和来源。';
  await panel.getByLabel('草稿', { exact: true }).fill(finalText);
  const next = await restart();
  const found = await next.companion.evaluate(() => window.wick.listMaterials({ query: '交接前最后一笔' }));
  assert.deepEqual(found.map(item => item.source), [source]);
  assert.equal(found[0].open, false);
  const reopened = await openPanel(next.app, () => next.companion.evaluate(row => window.wick.openMaterial(row), source), context);
  const doc = await state(reopened);
  assert.equal(doc.text, finalText);
  assert.equal(doc.original, original.text);
  assert.ok(!doc.pinned && !doc.focused);
  const path = join(outDir, 'materials-restart.png');
  await reopened.screenshot({ path, animations: 'disabled' });
  shots.push(path);
  await closePanel(reopened);
}

export async function smokeCodexMaterial(context) {
  const { app, companion, outDir, shots, theme } = context;
  const panel = await openPanel(app, () => byButton(companion, '将简报放到桌面').click(), context);
  const doc = await state(panel);
  assert.equal(doc.editable, false);
  assert.match(doc.text, /^未核实[\s\S]*移动端表现[\s\S]*下一轮补充[\s\S]*保留配色[\s\S]*Codex 自报[\s\S]*修复登录按钮[\s\S]*执行证据支持[\s\S]*接口未改动[\s\S]*case-50/);
  assert.equal((await nativeWindow(app, panel)).focused, false);
  const path = join(outDir, 'codex-material-' + theme + '.png');
  await panel.screenshot({ path, animations: 'disabled' });
  shots.push(path);
  await closePanel(panel);
  assert.equal((await companion.evaluate(() => window.wick.getCompanionState())).surface, 'delivery');
}
