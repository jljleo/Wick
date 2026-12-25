import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const base = '9e393d049f5ff3be81174ab618499679f6877e6c'
const script = fileURLToPath(new URL('../../scripts/check-v1-freeze.mjs', import.meta.url))

test('V1 冻结检查覆盖基线缺失、例外路径、暂存区与工作区', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'wick-freeze-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_')) delete env[key]
  }
  const git = (...args) => execFileSync('git', args, { cwd, env })
  const check = () => spawnSync(process.execPath, [script], { cwd, env, encoding: 'utf8' })
  const write = path => writeFileSync(join(cwd, path), 'changed')
  git('init', '-q')
  const missing = check()
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /基线/)
  assert.ok(missing.stderr.includes(base))

  const objects = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-path', 'objects'])
  writeFileSync(join(cwd, '.git/objects/info/alternates'), objects)
  git('read-tree', '-u', '--reset', base)
  write('v2/new.ts')
  write('test/wick-v2.test.ts')
  write('scripts/check-v1-freeze.mjs')
  git('add', '-f', 'v2/new.ts', 'test/wick-v2.test.ts', 'scripts/check-v1-freeze.mjs')
  writeFileSync(join(cwd, '.git/info/exclude'), 'src/ignored.ts\n')
  write('src/ignored.ts')
  const allowed = check()
  assert.equal(allowed.status, 0, allowed.stderr)

  write('components.json')
  git('add', 'components.json')
  writeFileSync(join(cwd, 'components.json'), git('show', base + ':components.json'))
  write('electron-builder.yml')
  git('mv', 'vitest.config.ts', 'v2/moved.ts')
  mkdirSync(join(cwd, 'src/new'))
  write('src/new/untracked.ts')
  write('scripts/added.mjs')
  git('add', 'scripts/added.mjs')
  const blocked = check()
  assert.equal(blocked.status, 1)
  for (const path of ['components.json', 'electron-builder.yml', 'vitest.config.ts', 'src/new/untracked.ts', 'scripts/added.mjs']) {
    assert.ok(blocked.stderr.includes(path), blocked.stderr)
  }
})
