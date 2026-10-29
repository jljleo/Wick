import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';

const fixture = fileURLToPath(new URL('./fixtures/dropdown-runtime.mjs', import.meta.url));
const bugs = {
  '0028': '保存完成后保留等待期间移到输入框的焦点',
  '0029': '设置保存期间同时禁用四个模型配置入口',
  '0030': '锁状态改变时共享设置菜单保留合法焦点',
  '0031': '模型搜索忽略输入法组合态确认',
  '0032': '关闭的思考菜单用 Home 和 End 定位首尾',
  '0033': '底部思考菜单在锁到达后关闭并保留合法焦点',
  '0034': '旧刷新快照不能覆盖已成功保存的模型',
  '0075': 'composer 搜索和菜单忽略输入法组合态方向键',
  '0078': '成功重读清除旧加载错误但保留发送错误',
};

for (const [bug, description] of Object.entries(bugs)) {
  test(`BUG-${bug}：真实 Electron ${description}`, { timeout: 45000 }, async t => {
    const directory = await mkdtemp(join(tmpdir(), `goallead-dropdown-${bug}-`));
    const env = { ...process.env, GOALLEAD_USER_DATA_DIR: join(directory, 'profile') };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(electron, [fixture, bug, directory], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const deadline = setTimeout(() => child.kill('SIGKILL'), 40000);
    try {
      const exit = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => resolve({ code, signal }));
      });
      assert.equal(exit.code, 0, `Electron fixture 启动或运行失败 (${JSON.stringify(exit)})\n${stdout}\n${stderr}`);
      const result = stdout.split('\n').find(line => line.startsWith('DROPDOWN_RESULT '));
      assert.ok(result, `Electron fixture 没有返回结果\n${stdout}\n${stderr}`);
      for (const record of JSON.parse(result.slice('DROPDOWN_RESULT '.length))) {
        await t.test(record.name, () => assert.deepEqual(record.actual, record.expected, record.name));
      }
    } finally {
      clearTimeout(deadline);
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise(resolve => child.once('close', resolve));
        child.kill('SIGKILL');
        await exited;
      }
      await rm(directory, { recursive: true, force: true });
    }
  });
}
