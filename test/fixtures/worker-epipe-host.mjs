import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBrowserWorker } from '../../src/worker-runtime.ts';
import { createLocalBrowserExecutor } from '../../src/worker-local.ts';

const workspace = await mkdtemp(join(tmpdir(), 'goallead-epipe-'));
const worker = createBrowserWorker({
  id: '11111111-1111-4111-8111-111111111111',
  executor: createLocalBrowserExecutor({ workspace, command: [process.execPath, '-e', 'process.exit(0)'] }),
});
const result = await worker.execute({
  executionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', session: 'epipe', code: '中'.repeat(50_000),
});
console.log(JSON.stringify(result));
await worker.close();
