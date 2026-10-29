import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRepositoryTools } from '../src/pi-agent.ts';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'goallead-repository-credentials-'));
  const tools = createRepositoryTools(root);
  const execute = async (name, params) => {
    const tool = tools.find(item => item.name === name);
    assert.ok(tool, `missing tool ${name}`);
    const result = await tool.execute('synthetic-call', params, undefined, undefined, {});
    return result.content[0].text;
  };
  return { root, execute, close: () => rm(root, { recursive: true, force: true }) };
}

test('BUG-0071：标准凭证文件不会进入 list_repo、read_repo 或 search_repo', async () => {
  const f = await fixture();
  try {
    const credentials = [
      '.npmrc', '.pypirc', '.netrc', '_netrc', '.git-credentials',
      '.yarnrc', '.yarnrc.yml', '.dockercfg', '.docker/config.json',
      '.terraformrc', 'terraform.rc', '.config/gh/hosts.yml',
    ];
    for (const name of [...credentials, 'visible.txt']) {
      const path = join(f.root, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, 'synthetic-repository-token\n');
    }

    const listed = JSON.parse(await f.execute('list_repo', { prefix: '' }));
    assert.deepEqual(listed.files, ['visible.txt']);

    for (const name of credentials) {
      await assert.rejects(f.execute('read_repo', { path: name, startLine: 1, endLine: 1 }), /不可读取/, name);
    }

    const searched = JSON.parse(await f.execute('search_repo', { query: 'synthetic-repository-token', prefix: '' }));
    assert.deepEqual(searched.matches.map(match => match.path), ['visible.txt']);
    assert.equal(searched.scanned, 1);
  } finally { await f.close(); }
});
