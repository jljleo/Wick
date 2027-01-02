import { toHome, type CallModel, type CallTool, type ToolReply, type FromHome, type ModelReply } from '../core/home-protocol.ts';
import { homeDriver } from './home-driver.ts';

globalThis.fetch = async () => { throw new Error('network disabled'); };
const port = process.parentPort;
const post = (event: FromHome) => port.postMessage(event);
function rpc<T>(onAbort: (id: string) => void) {
  const waiting = new Map<string, (result: T) => void>();
  return {
    async send(id: string, event: FromHome, signal: AbortSignal) {
      signal.throwIfAborted();
      const gate = Promise.withResolvers<T>();
      const abort = () => {
        onAbort(id);
        gate.reject(new Error('cancelled'));
      };
      signal.addEventListener('abort', abort, { once: true });
      waiting.set(id, gate.resolve);
      try {
        post(event);
        return await gate.promise;
      } finally {
        waiting.delete(id);
        signal.removeEventListener('abort', abort);
      }
    },
    reply(id: string, result: T) { waiting.get(id)?.(result); },
  };
}
const cancel = (requestId: string) => post({ type: 'cancel', requestId });
const models = rpc<ModelReply>(cancel);
const tools = rpc<ToolReply>(cancel);
const call: CallModel = (request, signal) => models.send(request.requestId, { type: 'ask', request }, signal);
const tool: CallTool = async (request, signal) => {
  const reply = await tools.send(request.callId, request, signal);
  if (!reply.ok) throw new Error(reply.error);
  return reply.result;
};

const driver = homeDriver(process.cwd(), call, post, tool);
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
    case 'tool_result': tools.reply(command.callId, command.reply); break;
    case 'reply': models.reply(command.requestId, command.result); break;
    case 'close': await driver.close(); process.exit(0);
    default: driver.send(command);
  }
});
