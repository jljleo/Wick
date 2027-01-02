import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'playwright/test';
import { voiceFixture } from './voice-fixture.mjs';

export async function verifyReading(out, packaged) {
  const f = await voiceFixture(packaged);
  const shots = ['reading.png', 'reading-hover.png', 'reading-compose.png', 'reading-wrap.png', 'reading-long.png', 'reading-short.png', 'reading-narrow.png', 'reading-notch.png', 'reading-markdown.png'].map(file => join(out, file));
  try {
    await f.launch();
    const { app, driver, page, field, button } = f;
    const settings = await driver.openConversation();
    const voice = settings.getByRole('switch', { name: '语音回答' });
    await voice.click();
    await expect(voice).not.toBeChecked();
    await settings.close();
    await driver.expand();
    await app.evaluate(({ clipboard }) => {
      clipboard.writeText = value => { globalThis.fixture.copied = value; };
    });
    await f.send('我叫小王', '记住了，你叫小王。');
    await expect(page.getByText('记住了，你叫小王。')).toBeVisible();
    await f.send('我叫什么？', '你叫小王。');
    await expect(page.getByText('你叫小王。', { exact: true })).toBeVisible();
    const thread = page.getByRole('log', { name: '对话记录' });
    await field().click();
    await driver.away();
    await expect(driver.island).toHaveAttribute('data-mode', 'pinned');
    const answers = thread.locator('article[data-role="assistant"]');
    const previous = thread.locator('article[data-role="user"]').first();
    const visibleActions = () => thread.getByRole('button').evaluateAll(buttons => buttons
      .filter(button => button.checkVisibility({ opacityProperty: true }))
      .map(button => button.getAttribute('aria-label')));
    const shot = async (target, path, actions, baseline) => {
      let image;
      await expect.poll(async () => {
        await target.hover();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const before = await visibleActions();
        const png = await app.evaluate(async ({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0];
          return (await win.webContents.capturePage()).resize({ width: win.getContentBounds().width }).toPNG().toString('base64');
        });
        image = Buffer.from(png, 'base64');
        await writeFile(path, image);
        return { before, after: await visibleActions(), changed: !baseline || !image.equals(baseline) };
      }, { message: path }).toEqual({ before: actions, after: actions, changed: true });
      return image;
    };
    const header = await page.locator('header button').evaluateAll(items =>
      items.map(el => el.getAttribute('aria-label') ?? el.textContent));
    assert.deepEqual(header, ['设置']);
    await expect(answers).toHaveCount(2);
    await expect(answers.locator('button')).toHaveCount(0);
    await expect(thread).not.toHaveAttribute('data-fade-top', '');
    await expect(thread).toHaveCSS('mask-image', 'none');
    const resting = await shot(field(), shots[0], []);
    const answer = answers.first().locator('.bubble');
    const firstQuestion = previous.locator('.bubble');
    await expect(driver.island).toHaveCSS('background-color', 'rgb(18, 19, 21)');
    await expect(answer).toHaveCSS('background-color', 'rgb(43, 44, 48)');
    await expect(page.locator('.field')).toHaveCSS('background-color', 'rgb(29, 30, 33)');
    await expect(firstQuestion).toHaveCSS('background-color', 'rgb(9, 101, 216)');
    for (const item of [firstQuestion, answer]) {
      await expect(item).toHaveCSS('font-size', '15px');
      await expect(item).toHaveCSS('line-height', '22.5px');
      await expect(item).toHaveCSS('border-left-width', '0px');
    }
    assert.equal(await answers.first().evaluate(el => el.getBoundingClientRect().top -
      el.previousElementSibling.getBoundingClientRect().bottom), 12);
    await expect(answer).toHaveCSS('border-bottom-left-radius', '5px');
    await expect(previous.locator('.bubble')).toHaveCSS('border-bottom-right-radius', '5px');
    for (const answer of [answers.first(), answers.last()]) {
      const before = await answer.boundingBox();
      await answer.locator('.bubble').hover();
      await expect(answer.locator('button')).toHaveCount(0);
      assert.deepEqual(await visibleActions(), []);
      assert.deepEqual(await answer.boundingBox(), before);
    }
    const position = await previous.boundingBox();
    const question = previous.locator('.bubble');
    const questionPosition = await question.boundingBox();
    await shot(question, shots[1], ['复制消息'], resting);
    assert.deepEqual(await previous.boundingBox(), position);
    assert.deepEqual(await question.boundingBox(), questionPosition);
    await field().hover();
    await thread.focus();
    await page.keyboard.press('Tab');
    const firstCopy = button('复制消息').first();
    const copyHint = page.getByRole('tooltip', { name: '复制消息' });
    await expect(firstCopy).toBeFocused();
    await expect(copyHint).toBeVisible();
    assert.deepEqual(await visibleActions(), ['复制消息']);
    await page.keyboard.press('Enter');
    await expect(button('已复制')).toBeVisible();
    assert.deepEqual(await question.boundingBox(), questionPosition);
    assert.equal(await app.evaluate(() => globalThis.fixture.copied), '我叫小王');
    await field().focus();
    assert.deepEqual(await visibleActions(), ['已复制']);
    await expect.poll(visibleActions).toEqual([]);
    assert.deepEqual(await previous.boundingBox(), position);

    const editor = field();
    const single = await editor.boundingBox();
    const send = await button('发送').boundingBox();
    await editor.fill('整理今天的讨论');
    await editor.press('Shift+Enter');
    await expect(editor).toHaveValue('整理今天的讨论\n');
    const double = await editor.boundingBox();
    assert.ok(double.height > single.height, '换行时输入框向上展开');
    await page.keyboard.insertText('列出决定\n标出负责人\n补上下一步');
    const draft = '整理今天的讨论\n列出决定\n标出负责人\n补上下一步';
    await expect(editor).toHaveValue(draft);
    const full = await editor.boundingBox();
    assert.ok(full.height > double.height, '多行文字继续展开');
    await shot(editor, shots[2], []);
    await expect(answers.last()).toBeInViewport({ ratio: 1 });
    await page.keyboard.insertText('\n注明截止日期\n最后给出英文摘要');
    const message = draft + '\n注明截止日期\n最后给出英文摘要';
    await editor.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    await expect(editor).toHaveValue(message);
    assert.equal(await f.count(), 2);
    assert.deepEqual(await editor.boundingBox(), full);
    assert.deepEqual(await button('发送').boundingBox(), send);
    assert.ok(await editor.evaluate(el => el.scrollHeight > el.clientHeight), '超过四行可在输入框内滚动');
    await app.evaluate(() => { globalThis.fixture.text = '已整理。'; });
    await editor.press('Enter');
    await expect(editor).toHaveValue('');
    await expect(editor).toBeFocused();
    await expect(answers.last().locator('.bubble')).toHaveText('已整理。');
    assert.equal(await thread.locator('[data-role="user"] .bubble').last().textContent(), message);
    assert.deepEqual(await editor.boundingBox(), single);

    const id = '0123456789abcdef'.repeat(6);
    const reply = '请在 Terminal 中核对完整的文件指纹，复制时保留所有字符。\n' + id;
    await f.send('这个文件的指纹在哪里核对？' + id, reply);
    await expect(answers.last().locator('.bubble')).toHaveText(reply, { useInnerText: true });
    await shot(field(), shots[3], []);
    const fieldBox = await page.locator('.field').boundingBox();
    const bubble = answers.last().locator('.bubble');
    const box = await bubble.boundingBox();
    assert.ok(Math.abs(box.x - fieldBox.x) <= 1, '回答气泡与输入框左侧对齐');
    assert.ok(Math.abs(box.width - fieldBox.width * 0.85) <= 1, '长回答保持 85% 的气泡宽度');
    const text = await bubble.evaluate((el, id) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const { left, right } = range.getBoundingClientRect();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const start = node.data.indexOf(id);
        if (start < 0) continue;
        range.setStart(node, start);
        range.setEnd(node, start + id.length);
        return { left, right, wrapped: range.getClientRects().length > 1 };
      }
      throw new Error('回答缺少完整指纹');
    }, id);
    assert.ok(text.left > box.x && text.right < box.x + box.width, '正文在气泡内留出间距');
    assert.ok(text.wrapped, '连续字符在回答内换行');
    assert.ok(await thread.evaluate(el => el.scrollWidth <= el.clientWidth), '长问题和回答不会横向溢出');
    await thread.evaluate(el => { el.scrollTop = 0; });
    await expect(thread).not.toHaveAttribute('data-fade-top', '');
    await expect(thread).toHaveCSS('mask-image', 'none');
    await editor.fill(draft);
    await expect(answers.first()).toBeInViewport({ ratio: 1 });
    assert.equal(await thread.evaluate(el => el.scrollTop), 0, '回看旧消息时编辑多行草稿不跳到底部');
    await editor.fill('');
    const viewport = await thread.boundingBox();
    const first = await firstQuestion.boundingBox();
    await thread.evaluate((el, top) => { el.scrollTop = top; }, first.y + first.height - viewport.y - 10);
    await expect(thread).toHaveAttribute('data-fade-top', '');
    const edge = await firstQuestion.boundingBox();
    assert.ok(Math.abs(edge.y + edge.height - viewport.y - 10) <= 1, '首条蓝色气泡只剩底部 10px');
    const sample = { x: Math.round(edge.x + edge.width / 2), y: Math.round(viewport.y + 7), width: 1, height: 1 };
    async function expectClearTop(rect, message) {
      const gutter = Math.floor((await thread.boundingBox()).x) - 8;
      await expect.poll(() => app.evaluate(async ({ BrowserWindow }, { rect, gutter }) => {
        const win = BrowserWindow.getAllWindows()[0];
        const pixels = (await win.webContents.capturePage(rect)).toBitmap();
        const paper = (await win.webContents.capturePage({ ...rect, x: gutter, width: 1 })).toBitmap();
        if (!pixels.length || !paper.length) throw new Error('未获取到对话或侧边留白像素');
        const scale = Math.sqrt(paper.length / (4 * rect.height));
        const stride = 4 * scale * rect.width;
        if (!Number.isInteger(scale) || pixels.length !== rect.width * paper.length) throw new Error('截图尺寸不一致');
        return pixels.reduce((max, value, i) => {
          const reference = Math.floor(i / stride) * 4 * scale + i % 4;
          return Math.max(max, Math.abs(value - paper[reference]));
        }, 0);
      }, { rect, gutter }), { message }).toBeLessThanOrEqual(2);
    }
    await expectClearTop(sample, '标题下方不露出蓝色气泡残片');
    const beforeClick = join(out, 'reading-before-click.png');
    const afterClick = join(out, 'reading-after-click.png');
    shots.push(beforeClick, afterClick);
    await shot(answer, beforeClick, []);
    await answer.click();
    await expect(thread).toBeFocused();
    await shot(answer, afterClick, []);
    assert.deepEqual(await firstQuestion.boundingBox(), edge, '点击回答时旧气泡不换行、不移位');
    await expectClearTop(sample, '点击回答后标题下方不露出旧气泡');
    await answer.dblclick();
    assert.ok(await answer.evaluate(el => {
      const selection = window.getSelection();
      return el.contains(selection.anchorNode) && selection.toString().trim().length > 0;
    }), '双击可以选中回答文字');
    await expectClearTop(sample, '选中回答文字后标题下方不露出旧气泡');
    await editor.click();
    await expect(editor).toBeFocused();
    await expectClearTop(sample, '回到输入框后标题下方仍不露出旧气泡');
    const hiddenCopy = await previous.locator('button').boundingBox();
    const point = { x: hiddenCopy.x + hiddenCopy.width / 2, y: viewport.y + 6 };
    assert.equal(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('button'), point),
      false, '遮住的复制按钮不能响应点击');
    await app.evaluate(() => { globalThis.fixture.copied = null; });
    await page.mouse.click(point.x, point.y);
    await field().click();
    assert.equal(await app.evaluate(() => globalThis.fixture.copied), null);
    const line = await answer.boundingBox();
    await page.mouse.click(line.x + line.width / 2, line.y + line.height + 6);
    await expect(thread).toBeFocused();
    await expectClearTop(sample, '点击消息间的空白后标题下方不露出旧气泡');
    await page.keyboard.press('Tab');
    await expect(firstCopy).toBeFocused();
    await expect(firstCopy).toBeInViewport({ ratio: 1 });
    assert.deepEqual(await visibleActions(), ['复制消息']);
    await expect(copyHint).toBeVisible();
    await thread.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(firstCopy).not.toBeInViewport();
    await expect(copyHint, '键盘聚焦的复制按钮滚出对话后提示关闭').toBeHidden();
    await expect(firstCopy).toBeFocused();
    await editor.click();
    await expect(thread).toHaveAttribute('data-fade-top', '');
    assert.match(await thread.evaluate(el => getComputedStyle(el).maskImage), /^linear-gradient\(/);
    const long = Array.from({ length: 24 }, (_, i) => `${i + 1}. 核对第 ${i + 1} 项 Deployment 配置和发布记录。`).join('\n');
    await f.send('列出 24 项检查', long);
    const items = bubble.locator('ol > li');
    await expect(items).toHaveText(Array.from({ length: 24 }, (_, i) => `核对第 ${i + 1} 项 Deployment 配置和发布记录。`));
    assert.equal(await page.evaluate(async () => (await window.home.run({ type: 'read' })).page.items.at(-1).text), long);
    await expect(thread).toHaveAttribute('data-fade-top', '');
    await shot(field(), shots[4], []);
    const firstLine = await items.first().evaluate(el => {
      const viewport = el.closest('[role="log"]').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = [...range.getClientRects()].filter(rect => rect.width > 0);
      return lines.findIndex(rect => rect.top >= viewport.top && rect.bottom <= viewport.bottom) + 1;
    });
    assert.equal(firstLine, 1, '长回答出现后第一行应完整可见');
    await editor.fill(draft);
    await expect(bubble).toBeInViewport();
    const from = (await f.events()).length;
    await f.send('简述结论', '检查通过。', true);
    await f.wait('wire', from);
    await expect(thread.getByText('简述结论', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(thread.getByRole('status', { name: '正在思考' })).toBeInViewport({ ratio: 1 });
    await f.release();
    await expect(bubble).toHaveText('检查通过。');
    await expect(answers.last()).toBeInViewport({ ratio: 1 });
    await shot(field(), shots[5], []);
    const checkTop = async offset => {
      const previousAnswer = await answers.nth(-2).locator('.bubble').boundingBox();
      const list = await thread.boundingBox();
      const strip = { x: Math.ceil(previousAnswer.x), y: Math.round(list.y + offset), width: Math.floor(previousAnswer.width), height: 3 };
      await expectClearTop(strip, '追问后标题下方不露出上一段的半行文字');
      const clipped = await answers.nth(-2).locator('li').evaluateAll(rows => {
        const log = rows[0].closest('[role="log"]');
        const inset = getComputedStyle(log).clipPath.match(/^inset\(([\d.]+)px/);
        const edge = log.getBoundingClientRect().top + Number(inset?.[1] ?? 0);
        return rows.some(row => {
          const range = document.createRange();
          range.selectNodeContents(row);
          return [...range.getClientRects()].some(rect => rect.top < edge - 1 && rect.bottom > edge + 1);
        });
      });
      assert.equal(clipped, false, '标题下方的列表文字必须整行显示');
    };
    await checkTop(13);
    const lastCopy = button('复制消息').last();
    await lastCopy.hover();
    await expect(copyHint).toBeVisible();
    const bottom = await thread.evaluate(el => el.scrollTop);
    await page.mouse.wheel(0, -6);
    await expect.poll(() => thread.evaluate(el => el.scrollTop)).toBeLessThan(bottom);
    await expect(copyHint, '鼠标不动，刚开始滚动就收起复制提示').toBeHidden();
    await page.mouse.wheel(0, -viewport.height);
    await expect(lastCopy).not.toBeInViewport();
    await expect(copyHint, '复制按钮滚出对话后提示保持关闭').toBeHidden();
    await editor.hover();
    await lastCopy.hover();
    await expect(copyHint).toBeVisible();
    await editor.hover();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.send('island:layout', { notch: true, width: 185, height: 32 });
    });
    await expect(driver.island).toHaveAttribute('data-form', 'notch');
    await thread.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await shot(field(), shots[7], []);
    await expect(driver.island).toHaveAttribute('data-form', 'notch');
    await checkTop(25);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setContentSize(380, 430);
      win.webContents.send('island:layout', { notch: false, width: 88, height: 28 });
    });
    await expect(driver.island).toHaveAttribute('data-form', 'pill');
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(380);
    await expect(answers.last()).toBeInViewport({ ratio: 1 });
    await f.send('检查这个版本号 ' + id, '按顺序检查：\n1. 核对版本号和文件名。\n2. 查看 Release Notes。\n\n' + id);
    await expect(bubble).toContainText('Release Notes');
    await expect(answers.last()).toBeInViewport({ ratio: 1 });
    await expect(button('发送')).toBeInViewport({ ratio: 1 });
    assert.ok(await thread.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    await shot(field(), shots[6], []);
    const markdown = [
      '我们是**用户和对话助手的关系**。', '',
      '```txt', id, '```', '',
      '| 名称 | 值 |', '| --- | --- |', `| 指纹 | ${id} |`,
    ].join('\n');
    await f.send('我们是什么关系？请附上指纹。', markdown);
    await expect(bubble.locator('strong')).toHaveText('用户和对话助手的关系');
    await expect(bubble.locator('strong')).toBeInViewport({ ratio: 1 });
    await expect(bubble).not.toContainText('**');
    await expect(bubble.locator('pre code')).toHaveText(id);
    await expect(bubble.locator('table td')).toHaveText(['指纹', id]);
    assert.equal(await page.evaluate(async () => (await window.home.run({ type: 'read' })).page.items.at(-1).text), markdown);
    assert.ok(await thread.evaluate(el => el.scrollWidth <= el.clientWidth), '窄窗代码和表格不撑宽对话记录');
    await shot(field(), shots[8], []);
    const literal = '2*3*(4+5)=54 https://example.org/search?pattern=*foo*&lang=zh';
    await f.send('保留公式和原始网址', literal);
    await expect(bubble).toHaveText(literal);
    assert.equal(await bubble.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.toString();
    }), literal);
    await f.verify();
    return shots;
  } finally {
    await f.cleanup();
  }
}
