import { net } from 'electron';
import { residentWorker } from './resident-worker.ts';
import type { ResidentOutput } from '../core/agent-protocol.ts';
import { createStructuredLogger } from '../core/logging.ts';

// Pi SDK uses global fetch. In Electron, route it through Chromium so model requests obey the app/system proxy instead of Node's direct network stack.
globalThis.fetch = ((input, init) => net.fetch(input instanceof URL ? input.toString() : input, init)) as typeof fetch;

// Session-plane only: one resident Agent conversation per process. Control-plane auth and catalog requests never reach this entry.
const port = process.parentPort;
const logger = createStructuredLogger({ service: 'pi-session-worker', destination: process.env.GOALLEAD_LOG_FILE });
const post = (message: ResidentOutput) => { if (port) port.postMessage(message); else if (process.connected) process.send?.(message); };
const finish = () => { setTimeout(() => process.exit(0), 20); };
const resident = residentWorker(post, finish);
async function receive(raw: unknown) {
  logger.debug('worker.receive', { kind: raw && typeof raw === 'object' && 'kind' in raw ? String(raw.kind) : 'unknown' });
  await resident.receive(raw);
}
if (port) { port.on('message', event => { void receive(event.data); }); }
else {
  process.on('message', message => { void receive(message); });
  process.on('disconnect', () => { resident.disconnect(); finish(); });
}
