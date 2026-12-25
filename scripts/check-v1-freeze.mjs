import { execFileSync } from 'node:child_process'

const base = '9e393d049f5ff3be81174ab618499679f6877e6c'
const frozen = [
  'src', 'native', 'extensions', 'build', '.pi', 'test', 'scripts',
  'electron-builder.yml', 'electron.vite.config.ts', 'components.json', 'vitest.config.ts',
  ':(exclude)test/wick-v2.test.ts', ':(exclude)scripts/check-v1-freeze.mjs',
]

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' })
}

try {
  git('cat-file', '-e', base + '^{commit}')
} catch {
  console.error(`无法读取 V1 冻结基线 ${base}，请确认在仓库中运行并拉取完整 Git 历史。`)
  process.exit(1)
}

process.chdir(git('rev-parse', '--show-toplevel').trimEnd())
const diff = ['diff', '--no-renames', '--name-only', '-z']
const paths = new Set([
  git(...diff, '--cached', base, '--', ...frozen),
  git(...diff, base, '--', ...frozen),
  git('ls-files', '--others', '--exclude-standard', '-z', '--', ...frozen),
].join('').split('\0').filter(Boolean))

if (paths.size) {
  console.error('V1 已封板，请仅开发 V2。以下路径存在变更：')
  for (const path of paths) console.error(path)
  process.exitCode = 1
}
