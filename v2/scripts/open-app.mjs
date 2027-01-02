import { execFileSync } from 'node:child_process';
import { basename, resolve } from 'node:path';

export function openApp(args, run = execFileSync, source = process.env) {
  if (args.length !== 1 || basename(args[0]) !== 'Wick V2.app') {
    throw new Error('请指定一个签名开发包目录，例如 node v2/scripts/open-app.mjs "v2/release/mac-arm64/Wick V2.app"');
  }
  const bundle = resolve(args[0]);
  const env = { ...source };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ASAR;
  delete env.NODE_OPTIONS;
  delete env.WICK_V2_SMOKE_ID;
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R=identifier "com.wick.v2.dev"', bundle], { env });
  run('/usr/bin/open', [bundle], { env });
}

if (import.meta.main) openApp(process.argv.slice(2));
