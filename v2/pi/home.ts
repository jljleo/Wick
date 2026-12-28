import { toHome, type CallModel, type FromHome, type ModelReply } from '../core/home-protocol.ts';
import { homeDriver } from './home-driver.ts';

globalThis.fetch = async () => { throw new Error('network disabled'); };
const port = process.parentPort;
const post = (event: FromHome) => port.postMessage(event);
const waiting = new Map<string, (result: ModelReply) => void>();

const call: CallModel = async (request, signal) => {
  signal.throwIfAborted();
  const { requestId } = request;
  const gate = Promise.withResolvers<ModelReply>();
  const abort = () => {
    post({ type: 'cancel', requestId });
    gate.reject(new Error('cancelled'));
  };
  signal.addEventListener('abort', abort, { once: true });
  waiting.set(requestId, gate.resolve);
  try {
    post({ type: 'ask', request });
    return await gate.promise;
  } finally {
    waiting.delete(requestId);
    signal.removeEventListener('abort', abort);
  }
};

const driver = homeDriver(process.cwd(), call, post);
port.on('message', async ({ data }) => {
  const result = toHome.safeParse(data);
  if (!result.success) process.exit(1);
  const command = result.data;
  switch (command.type) {
    case 'prepare': {
      const state = await driver.prepare(command.state).catch(() => null);
      post({ type: 'ready', ticket: command.ticket, state });
      break;
    }
    case 'reply': waiting.get(command.requestId)?.(command.result); break;
    case 'close': await driver.close(); process.exit(0);
    default: driver.send(command);
  }
});
