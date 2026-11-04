if (process.argv.includes('--reload')) {
  process.exit(0);
} else {
  let code = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) code += chunk;
  if (code === 'ok') console.log('page ready');
  else process.exitCode = 2;
}
