import { fauxProvider } from '@earendil-works/pi-ai';
import { createPiRuntime } from '../../src/pi/pi-agent.ts';
import { openPiSession } from '../../src/pi/pi-session.ts';
import { residentWorker } from '../../src/pi/resident-worker.ts';

const root = process.argv[2]!;
const runtime = await createPiRuntime(`${root}/pi`);
const faux = fauxProvider({ models: [{ id: 'vision', name: 'Vision', input: ['text', 'image'] }] });
runtime.registerNativeProvider(faux.provider);
await runtime.refresh({ allowNetwork: false });
faux.setResponses([() => {
  process.send?.({ kind: 'ephemeral-request-started' });
  return new Promise(() => {});
}]);
const worker = residentWorker(message => process.send?.(message), () => process.exit(0),
  (input, onPeerAction) => openPiSession(input, onPeerAction, runtime));
process.on('message', message => { void worker.receive(message); });
process.send?.({ kind: 'fixture-ready' });
