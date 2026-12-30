import { access, constants, copyFile, mkdir, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { resolveModel } from './local-model.mjs';

export async function stageModel(out, env = process.env) {
  const home = resolve('work/local-model');
  const model = await resolveModel(home, env.WICK_TEST_GGUF);
  const server = await realpath(env.WICK_TEST_LLAMA_SERVER || join(home, 'bin/llama-server'));
  await access(server, constants.X_OK);
  const bin = join(out, 'bin');
  await mkdir(bin, { recursive: true });
  await copyFile(model, join(out, basename(model)), constants.COPYFILE_FICLONE);
  await copyFile(server, join(bin, 'llama-server'));
  const folder = dirname(server);
  for (const name of await readdir(folder)) {
    if (!/^lib(?:llama(?:-common|-server-impl)?|mtmd|ggml[-\w]*)(?:\.\d+)*\.dylib$/.test(name)) continue;
    const source = await realpath(join(folder, name));
    if (dirname(source) !== folder) throw new Error('推理库须在 llama-server 同一目录内');
    await copyFile(source, join(bin, name), constants.COPYFILE_FICLONE);
  }
}
