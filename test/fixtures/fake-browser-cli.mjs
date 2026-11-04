import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const code = await new Promise(resolve => {
  let value = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { value += chunk; });
  process.stdin.on('end', () => resolve(value));
});
const workspace = process.env.BROWSER_WORKER_WORKSPACE;
if (code === 'ok') console.log('page ready');
else if (code === 'fail') { console.error('synthetic failure'); process.exitCode = 7; }
else if (code === 'big') { console.log('x'.repeat(70_000)); console.error('e'.repeat(20_000)); }
else if (code === 'screenshot') {
  const file = join(workspace, 'shot.png');
  writeFileSync(file, 'synthetic image');
  console.log(file);
} else if (code.startsWith('screenshot:')) {
  const file = join(workspace, 'shot.png');
  writeFileSync(file, code.slice('screenshot:'.length));
  console.log(file);
}
else if (code === 'outside') console.log('/tmp/outside.png');
else if (code === 'env') console.log(JSON.stringify({ secret: process.env.GOALLEAD_TEST_SECRET ?? null, telemetry: process.env.ANONYMIZED_TELEMETRY, session: process.env.BU_NAME,
  logFile: process.env.GOALLEAD_LOG_FILE ?? null, executionId: process.env.GOALLEAD_WORKER_EXECUTION_ID ?? null }));
else if (code === 'sleep') setTimeout(() => console.log('late'), 60_000);
else if (code.startsWith('spawn:')) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
  writeFileSync(code.slice(6), String(child.pid));
  setTimeout(() => {}, 60_000);
}
else process.exitCode = 2;
