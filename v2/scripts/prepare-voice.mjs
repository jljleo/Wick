import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream, lstatSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const voiceRoot = resolve(import.meta.dirname, '../../work/wick-v2-assets');
const model = 'vits-melo-tts-zh_en';
const archiveHash = '826530766943389dad1512371db97997f51676922039268178105d79b5db8217';
const archiveUrl = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/' + model + '.tar.bz2';
const files = {
  'LICENSE': '88a50e5a02bbc2a5c2f084dc19da751aa97b1690f5fda76cd8005c8634d1ca70',
  'README.md': 'ae6e44dead53dfdbd5b4a77106226f3118eb910222b46cb5533a3860773fc6c7',
  'date.fst': 'eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718',
  'new_heteronym.fst': 'ca14b2127e27baa571664e4bb791e143e7425f56a6bc29db08d74f97e6aa4e29',
  'number.fst': '743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd',
  'phone.fst': '1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7',
  'lexicon.txt': '7236884b02435ac5d10cf69b4be40a61b45aa676b5300f0e412f185748fee528',
  'tokens.txt': 'd18664a7e12bd7ea1022ddaf951e534e136815016c5a809d6b64156bffb4369d',
  'model.onnx': 'bf30582eb1b012250a35b1a4a80e7dfbcf8485e7bb9de0d95efbbeef0e4ad86d',
};
const notices = {
  'sherpa-onnx-LICENSE': ['k2-fsa/sherpa-onnx/v2.0.3/LICENSE', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
  'onnxruntime-LICENSE': ['microsoft/onnxruntime/v1.28.2/LICENSE', '2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c'],
  'onnxruntime-ThirdPartyNotices.txt': ['microsoft/onnxruntime/v1.28.2/ThirdPartyNotices.txt', '0e07b95f3a8d6230037707c5c4a2b554d12c4cb67369669ac255635528ffcee2'],
};

export async function verifyFile(path, expected) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new Error('语音资源缺失或类型错误，请运行 node v2/scripts/prepare-voice.mjs --download');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw new Error('语音资源 SHA-256 校验失败');
}

export async function verifyAssets(root) {
  for (const [file, hash] of Object.entries(files)) await verifyFile(join(root, 'model', file), hash);
  for (const [file, [, hash]] of Object.entries(notices)) await verifyFile(join(root, 'notices', file), hash);
}

const platform = 'sherpa-onnx-darwin-' + process.arch;
export const voiceResources = [
  { from: join(voiceRoot, 'model'), to: 'voice/model', filter: Object.keys(files) },
  { from: join(voiceRoot, 'notices'), to: 'voice/notices', filter: Object.keys(notices) },
  ...['sherpa-onnx-node', platform].map(name => ({
    from: resolve('node_modules', name), to: 'voice/node_modules/' + name,
    filter: ['*.js', '*.json', '*.node', '*.dylib', 'README.md'],
  })),
];

export async function verifyBundle({ appOutDir }) {
  const root = join(appOutDir, 'Wick V2.app/Contents/Resources/voice');
  await verifyAssets(root);
  for (const name of ['sherpa-onnx-node', platform]) {
    const info = JSON.parse(await readFile(join(root, 'node_modules', name, 'package.json'), 'utf8'));
    if (info.name !== name || info.version !== '2.0.3') throw new Error('语音资源运行库版本不符');
  }
  for (const file of ['sherpa-onnx.node', 'libsherpa-onnx-c-api.dylib', 'libonnxruntime.dylib']) {
    if (!(await lstat(join(root, 'node_modules', platform, file))).isFile()) throw new Error('语音资源运行库缺失');
  }
}

function download(url, target) {
  execFileSync('/usr/bin/curl', ['--fail', '--show-error', '--location', '--proto', '=https',
    '--proto-redir', '=https', '--retry', '2', '--output', target, url], { stdio: 'inherit' });
}

export async function prepare(root, source) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const temp = await mkdtemp(join(root, '.staging-'));
  try {
    const archive = source === '--download' ? join(temp, 'model.tar.bz2') : resolve(source);
    if (source === '--download') download(archiveUrl, archive);
    await verifyFile(archive, archiveHash);
    execFileSync('/usr/bin/tar', ['-xjf', archive, '-C', temp, ...Object.keys(files).map(name => model + '/' + name)]);
    await rename(join(temp, model), join(temp, 'model'));
    await mkdir(join(temp, 'notices'));
    for (const [name, [path, hash]] of Object.entries(notices)) {
      const file = join(root, 'notices', name);
      if (source === '--download' && !lstatSync(file, { throwIfNoEntry: false })) {
        const staged = join(temp, 'notices', name);
        download('https://raw.githubusercontent.com/' + path, staged);
        await verifyFile(staged, hash);
        await mkdir(join(root, 'notices'), { recursive: true });
        await rename(staged, file);
      }
      await verifyFile(file, hash);
    }
    for (const [name, hash] of Object.entries(files)) await verifyFile(join(temp, 'model', name), hash);
    if (!lstatSync(join(root, 'model'), { throwIfNoEntry: false })) await rename(join(temp, 'model'), join(root, 'model'));
    await verifyAssets(root);
  } finally { await rm(temp, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const source = process.argv[2];
  if (source && source !== '--verify') await prepare(voiceRoot, source);
  else await verifyAssets(voiceRoot);
  console.log(JSON.stringify({ model, archiveHash, runtime: '2.0.3', files: Object.keys(files), notices: Object.keys(notices) }));
}
