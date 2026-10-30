process.on('SIGTERM', () => {
  setTimeout(() => process.exit(0), 1200);
});
console.log('GOALLEAD_CDP_URL=ws://127.0.0.1/synthetic');
setTimeout(() => {}, 60_000);
