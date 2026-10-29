import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrowserWorker } from '../src/worker-runtime.ts';
import { createLocalBrowserExecutor } from '../src/worker-local.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = join(root, 'workers/browser');
const page = `file://${join(root, 'test/fixtures/browser-page.html')}`;
const executionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

test('真实本地 browser-worker：隔离 Chromium、合成页面操作、会话与截图', { timeout: 120_000 }, async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'goallead-real-browser-'));
  const worker = createBrowserWorker({
    id: '11111111-1111-4111-8111-111111111111',
    executor: createLocalBrowserExecutor({
      workspace,
      command: ['uv', 'run', '--project', project, 'browser-use'],
      launcherCommand: ['uv', 'run', '--project', project, 'python', join(project, 'launcher.py')],
    }),
  });
  try {
    const first = await worker.execute({ executionId, session: 'integration', code: `
new_tab(${JSON.stringify(page)})
wait_for_load()
synthetic_python_variable = 42
fill_input('#goal', 'changed')
print(js("document.querySelector('#goal').value"))
`, timeoutMs: 60_000 });
    assert.equal(first.outcome, 'completed', JSON.stringify(first));
    assert.match(first.stdout, /changed/);

    const second = await worker.execute({ executionId, session: 'integration', code: `
print('synthetic_python_variable' in globals())
js("document.querySelector('#submit').click()")
print(js("document.querySelector('#output').textContent"))
print(capture_screenshot())
`, timeoutMs: 60_000 });
    assert.equal(second.outcome, 'completed', JSON.stringify(second));
    assert.match(second.stdout, /False/);
    assert.match(second.stdout, /changed/);
    assert.equal(second.screenshots.length, 1, JSON.stringify(second));
    const image = second.screenshots[0];
    assert.ok(image && !image.startsWith('..') && !image.startsWith('/'));
    assert.ok((await stat(join(workspace, image))).size > 0);

    const active = worker.execute({ executionId, session: 'integration', code: 'import time\ntime.sleep(60)', timeoutMs: 60_000 });
    await new Promise(resolve => setTimeout(resolve, 100));
    await worker.cancel(executionId);
    assert.equal((await active).outcome, 'cancelled');
    const timed = await worker.execute({ executionId, session: 'integration', code: 'import time\ntime.sleep(60)', timeoutMs: 1000 });
    assert.equal(timed.outcome, 'timed_out');
  } finally {
    await worker.close();
    await rm(workspace, { recursive: true, force: true });
  }
});
