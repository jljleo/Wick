import { setTimeout as delay } from 'node:timers/promises';

if (process.argv.includes('--reload')) {
  await delay(60_000);
} else {
  let code = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) code += chunk;
  if (code === 'ok') console.log('page ready');
  else process.exitCode = 2;
}
