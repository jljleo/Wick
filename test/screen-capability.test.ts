import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ScreenCapability } from '../src/screen/screen-capability.ts';
import type { ScreenOsPort, StagedImageView } from '../src/screen/screen-contract.ts';
import { ScreenPreferences } from '../src/screen/screen-preferences.ts';
import { agentStoredEventSchema } from '../src/core/agent-contract.ts';
import type { AgentEvent } from '../src/storage/domain.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z9ZkAAAAASUVORK5CYII=', 'base64');

function screenPort(): ScreenOsPort {
  return {
    async getPermissionStatus() { return 'granted' as const; },
    async openPermissionSettings() {},
    async listWindows() { return []; },
    async captureCursorDisplay() { return { label: '当前屏幕', png }; },
    async captureWindow(sourceId) { return { label: `窗口 ${sourceId}`, png }; },
  };
}

function capabilityRun(directory: string, sessionId = randomUUID()) {
  return {
    session: { sessionId, directory },
    runId: randomUUID(),
    signal: new AbortController().signal,
    active: () => true,
  };
}

function storedEvent(
  event: AgentEvent,
  input: ReturnType<typeof capabilityRun>,
) {
  return agentStoredEventSchema.parse({
    ...event,
    id: 1,
    agentId: input.session.sessionId,
    runId: input.runId,
    at: new Date().toISOString(),
  });
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'codelead-screen-'));
  return {
    dataDirectory: join(root, 'data'),
    async close() { await rm(root, { recursive: true, force: true }); },
  };
}

test('屏幕偏好缺失时使用默认值，首次写入以 0600 权限原子保存', async () => {
  const f = await fixture();
  const preferences = new ScreenPreferences(f.dataDirectory);
  try {
    assert.deepEqual(await preferences.load(), { version: 2, autoContextEnabled: true, desktopControlEnabled: true, ephemeral: false });
    assert.deepEqual(await preferences.set({ ephemeral: true }), {
      version: 2,
      autoContextEnabled: true,
      desktopControlEnabled: true,
      ephemeral: true,
    });
    assert.deepEqual(await preferences.load(), { version: 2, autoContextEnabled: true, desktopControlEnabled: true, ephemeral: true });
    const file = join(f.dataDirectory, 'screen-settings.json');
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  } finally {
    await f.close();
  }
});

test('屏幕偏好从 v1 平滑升级并在缺字段时回退默认开关', async () => {
  const f = await fixture();
  const preferences = new ScreenPreferences(f.dataDirectory);
  try {
    await mkdir(f.dataDirectory, { recursive: true });
    const file = join(f.dataDirectory, 'screen-settings.json');
    await writeFile(file, '{"version":1,"ephemeral":true}\n');
    assert.deepEqual(await preferences.load(), {
      version: 2, autoContextEnabled: true, desktopControlEnabled: true, ephemeral: true,
    });
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {
      version: 2, autoContextEnabled: true, desktopControlEnabled: true, ephemeral: true,
    });
  } finally {
    await f.close();
  }
});

test('并发补丁不会互相覆盖', async () => {
  const f = await fixture();
  const preferences = new ScreenPreferences(f.dataDirectory);
  try {
    await Promise.all([
      preferences.set({ ephemeral: true }),
      preferences.set({ autoContextEnabled: false }),
    ]);
    const settings = await preferences.load();
    assert.equal(settings.ephemeral, true);
    assert.equal(settings.autoContextEnabled, false);
  } finally {
    await f.close();
  }
});

test('屏幕偏好损坏时明确报错且绝不静默覆盖原文件', async () => {  const f = await fixture();
  const preferences = new ScreenPreferences(f.dataDirectory);
  try {
    await mkdir(f.dataDirectory, { recursive: true });
    const file = join(f.dataDirectory, 'screen-settings.json');
    const corrupt = '{"version":1,"ephemeral":true,"unknown":true}\n';
    await writeFile(file, corrupt);
    await assert.rejects(preferences.load(), error => {
      assert.equal((error as { status?: number }).status, 500);
      assert.match((error as Error).message, /设置文件无效.*原文件已保留/);
      return true;
    });
    assert.equal(await readFile(file, 'utf8'), corrupt);
  } finally {
    await f.close();
  }
});

test('看屏能力连续暂存至少五张图片并可即时丢弃', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(),
    preferences: new ScreenPreferences(f.dataDirectory),
  });
  try {
    const staged: StagedImageView[] = [];
    staged.push(await capability.stageCapture({ mode: 'cursor-display' }));
    staged.push(await capability.stageCapture({ mode: 'window', sourceId: 'window-1' }));
    for (let index = 0; index < 3; index += 1) {
      staged.push(await capability.stageRawImage({
        source: index % 2 ? 'drop' : 'paste',
        label: `图片 ${index + 1}`,
        mimeType: 'image/png',
        bytes: png,
      }));
    }
    assert.equal(capability.listStaged().length, 5);
    assert.equal(new Set(staged.map(image => image.id)).size, 5);
    assert.match(staged[0]!.previewDataUrl, /^data:image\/png;base64,/);
    capability.discard(staged[2]!.id);
    assert.deepEqual(capability.listStaged().map(image => image.id), [
      staged[0]!.id, staged[1]!.id, staged[3]!.id, staged[4]!.id,
    ]);
    assert.throws(() => capability.discard(staged[2]!.id), error => {
      assert.equal((error as { status?: number }).status, 404);
      return true;
    });
  } finally {
    await f.close();
  }
});

test('非图片附件交给其他能力认领，混合未知编号仍按 404 fail-closed', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(),
    preferences: new ScreenPreferences(f.dataDirectory),
  });
  const run = capabilityRun(join(f.dataDirectory, 'browser-tasks', randomUUID()));
  try {
    assert.equal(await capability.prepareRunAttachments(run, [randomUUID()]), null,
      '没有暂存图片时不得抛错拦住本地文件 Context');
    const image = await capability.stageRawImage({ source: 'paste', label: '截图', mimeType: 'image/png', bytes: png });
    await assert.rejects(capability.prepareRunAttachments(run, [image.id, randomUUID()]),
      error => (error as { status?: number }).status === 404);
    assert.equal(capability.listStaged().some(item => item.id === image.id), true, '无效批次不得消费已暂存图片');
  } finally {
    await f.close();
  }
});

test('持久模式在任务目录写 0600 图片并可经事件归属解析', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(),
    preferences: new ScreenPreferences(f.dataDirectory),
  });
  const run = capabilityRun(join(f.dataDirectory, 'browser-tasks', randomUUID()));
  try {
    await mkdir(run.session.directory, { recursive: true });
    const first = await capability.stageRawImage({
      source: 'paste',
      label: '界面截图',
      mimeType: 'image/png',
      bytes: png,
    });
    const second = await capability.stageCapture({ mode: 'cursor-display' });
    const consumed = await capability.consumeForRun(
      run,
      [first.id, second.id],
      { ephemeral: false },
    );
    assert.deepEqual(consumed.images.map(image => image.mimeType), ['image/png', 'image/png']);
    assert.equal(consumed.images[0]?.data, png.toString('base64'));
    assert.equal(consumed.event.screenAttachments?.length, 2);
    const paths = consumed.event.screenAttachments!.map(attachment => attachment.path);
    assert.ok(paths.every(path => path && /^screen-[0-9a-f-]+\.png$/.test(path)));
    const files = await readdir(run.session.directory);
    assert.deepEqual(files.sort(), paths.map(path => path!).sort());
    for (const file of files) {
      assert.equal((await stat(join(run.session.directory, file))).mode & 0o777, 0o600);
    }
    const stored = storedEvent(consumed.event, run);
    const resolved = await capability.resolveArtifactPath({
      session: run.session,
      event: stored,
      path: paths[0]!,
    });
    assert.equal(resolved, await realpath(join(run.session.directory, paths[0]!)));
    assert.deepEqual(await readFile(resolved!), png);
    assert.deepEqual(capability.listStaged(), []);
    await capability.commit(run.runId);
    assert.equal((await readdir(run.session.directory)).length, 2);
  } finally {
    await f.close();
  }
});

test('20/21/24/25/32 MiB 原图均可暂存、传输和预览，超限不污染暂存池', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(),
    preferences: new ScreenPreferences(f.dataDirectory),
  });
  try {
    for (const mebibytes of [20, 21, 24, 25, 32]) {
      const size = mebibytes * 1024 * 1024;
      const bytes = Buffer.concat([png, Buffer.alloc(size - png.length)]);
      const staged = await capability.stageRawImage({
        source: 'drop', label: `${mebibytes} MiB 图片`, mimeType: 'image/png', bytes,
      });
      assert.equal(staged.byteLength, size);
      const run = capabilityRun(join(f.dataDirectory, 'browser-tasks', randomUUID()));
      const consumed = await capability.consumeForRun(run, [staged.id], { ephemeral: false });
      assert.equal(consumed.images[0]!.data.length, Math.ceil(size / 3) * 4);
      const path = consumed.event.screenAttachments![0]!.path!;
      const resolved = await capability.resolveArtifactPath({
        session: run.session, event: storedEvent(consumed.event, run), path,
      });
      assert.equal((await stat(resolved!)).size, size, `${mebibytes} MiB 预览`);
      await capability.commit(run.runId);
    }
    const before = capability.listStaged();
    await assert.rejects(capability.stageRawImage({
      source: 'drop', label: '超限图片', mimeType: 'image/png',
      bytes: Buffer.alloc(32 * 1024 * 1024 + 1),
    }), error => (error as { status?: number }).status === 413);
    assert.deepEqual(capability.listStaged(), before);
  } finally {
    await f.close();
  }
});

test('阅后即焚模式消费五张图片时不产生任何磁盘文件', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(),
    preferences: new ScreenPreferences(f.dataDirectory),
  });
  const run = capabilityRun(join(f.dataDirectory, 'browser-tasks', randomUUID()));
  try {
    await mkdir(run.session.directory, { recursive: true });
    const ids = [];
    for (let index = 0; index < 5; index += 1) {
      ids.push((await capability.stageRawImage({
        source: 'drop',
        label: `临时图片 ${index + 1}`,
        mimeType: 'image/png',
        bytes: png,
      })).id);
    }
    const consumed = await capability.consumeForRun(run, ids, { ephemeral: true });
    assert.equal(consumed.images.length, 5);
    assert.deepEqual(consumed.event.screenAttachments?.map(item => ({
      path: item.path,
      ephemeral: item.ephemeral,
    })), Array.from({ length: 5 }, () => ({ path: null, ephemeral: true })));
    assert.deepEqual(await readdir(run.session.directory), []);
    await capability.commit(run.runId);
    assert.deepEqual(await readdir(run.session.directory), []);
  } finally {
    await f.close();
  }
});

test('图片回滚清理失败时保留待清理记录并允许重试', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(), preferences: new ScreenPreferences(f.dataDirectory),
  });
  const run = capabilityRun(join(f.dataDirectory, 'browser-tasks', randomUUID()));
  try {
    const staged = await capability.stageCapture({ mode: 'cursor-display' });
    const consumed = await capability.consumeForRun(run, [staged.id], { ephemeral: false });
    const file = join(run.session.directory, consumed.event.screenAttachments![0]!.path!);
    await unlink(file);
    await mkdir(file);
    await assert.rejects(capability.restoreOnAbort(run.runId), /清理失败.*重试/);
    assert.deepEqual(capability.listStaged().map(image => image.id), [staged.id],
      '即使文件清理失败，图片也必须先恢复为可重试状态');
    await assert.rejects(capability.cleanupSession(run.session.sessionId), /清理失败.*重试/);
    await rm(file, { recursive: true });
    await capability.cleanupSession(run.session.sessionId);
    assert.deepEqual(capability.listStaged().map(image => image.id), [staged.id]);
    capability.discard(staged.id);
  } finally { await f.close(); }
});

test('旧 Run 的延迟清理不得删除新 Run 同名替换文件', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(), preferences: new ScreenPreferences(f.dataDirectory),
  });
  const firstRun = capabilityRun(join(f.dataDirectory, 'browser-tasks', randomUUID()));
  try {
    const staged = await capability.stageCapture({ mode: 'cursor-display' });
    const first = await capability.consumeForRun(firstRun, [staged.id], { ephemeral: false });
    const file = join(firstRun.session.directory, first.event.screenAttachments![0]!.path!);
    await unlink(file);
    await mkdir(file);
    await assert.rejects(capability.restoreOnAbort(firstRun.runId), /清理失败/);
    await rm(file, { recursive: true });

    const secondRun = { ...capabilityRun(firstRun.session.directory, firstRun.session.sessionId), runId: randomUUID() };
    const second = await capability.consumeForRun(secondRun, [staged.id], { ephemeral: false });
    await capability.commit(secondRun.runId);
    await capability.cleanupSession(firstRun.session.sessionId);
    assert.equal((await stat(file)).size, png.length);
    assert.equal(second.event.screenAttachments![0]!.path, first.event.screenAttachments![0]!.path);
  } finally { await f.close(); }
});

test('看屏产物拒绝路径穿越、伪造内容、跨事件与跨任务读取', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(),
    preferences: new ScreenPreferences(f.dataDirectory),
  });
  const run = capabilityRun(join(f.dataDirectory, 'browser-tasks', randomUUID()));
  try {
    await mkdir(run.session.directory, { recursive: true });
    const staged = await capability.stageCapture({ mode: 'cursor-display' });
    const consumed = await capability.consumeForRun(run, [staged.id], { ephemeral: false });
    const stored = storedEvent(consumed.event, run);
    const path = stored.screenAttachments![0]!.path!;

    await assert.rejects(capability.resolveArtifactPath({
      session: run.session,
      event: {
        ...stored,
        screenAttachments: [{ ...stored.screenAttachments![0]!, path: `../${path}` }],
      },
      path: `../${path}`,
    }), error => (error as { status?: number }).status === 403);

    await writeFile(join(run.session.directory, path), 'not-an-image');
    await assert.rejects(capability.resolveArtifactPath({
      session: run.session,
      event: stored,
      path,
    }), error => (error as { status?: number }).status === 403);

    await writeFile(join(run.session.directory, path), png, { mode: 0o600 });
    await assert.rejects(capability.resolveArtifactPath({
      session: run.session,
      event: {
        ...stored,
        screenAttachments: [{ ...stored.screenAttachments![0]!, path: 'other-screen.png' }],
      },
      path,
    }), error => (error as { status?: number }).status === 403);

    await assert.rejects(capability.resolveArtifactPath({
      session: { ...run.session, sessionId: randomUUID() },
      event: stored,
      path,
    }), error => (error as { status?: number }).status === 403);
  } finally {
    await f.close();
  }
});

test('魔数归一化：扩展名/MIME 误标或省略 mimeType 的 WebP 仍按真实格式暂存', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({ port: screenPort(), preferences: new ScreenPreferences(f.dataDirectory) });
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from('VP8 ')]);
  try {
    const misnamed = await capability.stageRawImage({
      source: 'drop', label: '其实是 webp.jpg', mimeType: 'image/jpeg', bytes: webp,
    });
    assert.equal(misnamed.mimeType, 'image/webp');
    assert.match(misnamed.previewDataUrl, /^data:image\/webp;base64,/);

    const extensionless = await capability.stageRawImage({ source: 'paste', label: '粘贴图片', bytes: webp });
    assert.equal(extensionless.mimeType, 'image/webp');

    const run = capabilityRun(join(f.dataDirectory, 'browser-tasks', randomUUID()));
    const consumed = await capability.consumeForRun(run, [misnamed.id], { ephemeral: false });
    assert.deepEqual(consumed.images, [{ data: webp.toString('base64'), mimeType: 'image/webp' }]);
    assert.equal(consumed.event.screenAttachments?.[0]?.path?.endsWith('.webp'), true);

    await assert.rejects(capability.stageRawImage({
      source: 'drop', label: '假图片', mimeType: 'image/png', bytes: Buffer.from('not an image'),
    }), error => (error as { status?: number }).status === 415);
  } finally {
    capability.dispose();
    await f.close();
  }
});

test('createThumbnail 仅压缩预览，消费与持久化仍使用原始全量字节', async () => {
  const f = await fixture();
  const calls: Array<{ length: number; mimeType: string }> = [];
  const capability = new ScreenCapability({
    port: screenPort(),
    preferences: new ScreenPreferences(f.dataDirectory),
    createThumbnail: async (bytes, mimeType) => {
      calls.push({ length: bytes.length, mimeType });
      return { bytes: png.subarray(0, 40), mimeType: 'image/png' };
    },
  });
  try {
    const staged = await capability.stageCapture({ mode: 'cursor-display' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.mimeType, 'image/png');
    const preview = Buffer.from(staged.previewDataUrl.split(',')[1]!, 'base64');
    assert.deepEqual(preview, png.subarray(0, 40));
    assert.equal(staged.byteLength, png.length);
    assert.equal(staged.mimeType, 'image/png');

    const run = capabilityRun(join(f.dataDirectory, 'browser-tasks', randomUUID()));
    const consumed = await capability.consumeForRun(run, [staged.id], { ephemeral: true });
    assert.equal(consumed.images[0]!.data, png.toString('base64'));
    await capability.commit(run.runId);

    const invalidThumb = new ScreenCapability({
      port: screenPort(), preferences: new ScreenPreferences(f.dataDirectory),
      createThumbnail: async () => ({ bytes: Buffer.from('nope'), mimeType: 'image/png' }),
    });
    const fallback = await invalidThumb.stageCapture({ mode: 'cursor-display' });
    assert.match(fallback.previewDataUrl, /^data:image\/png;base64,/);
    assert.equal(Buffer.from(fallback.previewDataUrl.split(',')[1]!, 'base64').length, png.length);
    invalidThumb.dispose();
  } finally {
    capability.dispose();
    await f.close();
  }
});

test('未消费的暂存图片超过 stagedTtlMs 后被惰性与定时清理，不设数量上限', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(), preferences: new ScreenPreferences(f.dataDirectory), stagedTtlMs: 40,
  });
  try {
    const first = await capability.stageRawImage({ source: 'paste', label: '旧图', bytes: png });
    await new Promise(resolveWait => setTimeout(resolveWait, 70));
    const second = await capability.stageRawImage({ source: 'paste', label: '新图', bytes: png });
    assert.deepEqual(capability.listStaged().map(image => image.id), [second.id]);
    const run = capabilityRun(join(f.dataDirectory, 'browser-tasks', randomUUID()));
    await assert.rejects(capability.consumeForRun(run, [first.id], { ephemeral: true }),
      error => (error as { status?: number }).status === 404);

    await new Promise(resolveWait => setTimeout(resolveWait, 90));
    assert.deepEqual(capability.listStaged(), []);
  } finally {
    capability.shutdown();
    await f.close();
  }
});

test('C7：dispose 也必须清空暂存池，避免停机后图片常驻内存', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(), preferences: new ScreenPreferences(f.dataDirectory),
  });
  try {
    await capability.stageRawImage({ source: 'paste', label: '图', bytes: png });
    capability.dispose();
    assert.deepEqual(capability.listStaged(), []);
  } finally {
    capability.shutdown();
    await f.close();
  }
});

test('S06-5 & S06-15：consumeForRun 与 restoreOnAbort 串行互斥防丢图与孤儿文件，shutdown 清理暂存池', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(),
    preferences: new ScreenPreferences(f.dataDirectory),
  });
  const sessionDir = join(f.dataDirectory, 'browser-tasks', randomUUID());
  const controller = new AbortController();
  const run = {
    session: { sessionId: randomUUID(), directory: sessionDir },
    runId: randomUUID(),
    signal: controller.signal,
    active: () => !controller.signal.aborted,
  };
  try {
    const first = await capability.stageRawImage({ source: 'paste', label: '图1', bytes: png });
    const second = await capability.stageRawImage({ source: 'paste', label: '图2', bytes: png });
    const consumePromise = capability.consumeForRun(run, [first.id, second.id], { ephemeral: false });
    // Abort concurrently while consumeForRun is awaiting disk I/O
    controller.abort();
    const restorePromise = capability.restoreOnAbort(run.runId);
    await assert.rejects(consumePromise, /停止/);
    await restorePromise;
    assert.deepEqual(
      capability.listStaged().map(i => i.id).sort(),
      [first.id, second.id].sort(),
      '并发中止不得丢失暂存图片',
    );
    assert.deepEqual(await readdir(sessionDir).catch(() => []), [], '并发中止不得遗留孤儿文件');

    capability.shutdown();
    assert.deepEqual(capability.listStaged(), []);
  } finally {
    capability.shutdown();
    await f.close();
  }
});

test('⑤：Run 串行锁在队尾按身份清理，不残留也不误删后继锁', async () => {
  const f = await fixture();
  const capability = new ScreenCapability({
    port: screenPort(),
    preferences: new ScreenPreferences(f.dataDirectory),
  });
  const sessionDir = join(f.dataDirectory, 'browser-tasks', randomUUID());
  const run = capabilityRun(sessionDir);
  const locks = capability as unknown as { locks: Map<string, Promise<unknown>> };
  try {
    for (let index = 0; index < 3; index += 1) {
      const current = index === 0 ? run : capabilityRun(sessionDir);
      const image = await capability.stageRawImage({ source: 'paste', label: `图${index}`, bytes: png });
      await capability.consumeForRun(current, [image.id], { ephemeral: true });
      // 同一个 Run 上并发排队：队尾清理必须按身份判定，不能把后继链一起删掉。
      await Promise.all([
        capability.restoreOnAbort(current.runId),
        capability.restoreOnAbort(current.runId),
      ]);
      assert.equal(locks.locks.size, 0, '队列跑完必须按身份回收锁，否则每个 run 都会留下一条悬挂的 Promise 链');
    }
  } finally {
    capability.shutdown();
    await f.close();
  }
});
