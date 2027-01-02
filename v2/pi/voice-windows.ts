import { isDeepStrictEqual } from 'node:util';
import type { Context, ImageContent, TextContent } from '@earendil-works/pi-ai';
import { estimate, limits, tokensForBytes } from '../core/budget.ts';
import {
  prepareScreenArgs, type AssistantContent, type HomeModel, type ModelRequest, type ToolRequest, type ToolResult,
} from '../core/home-protocol.ts';
import { screenTool } from './screen-tool.ts';

export type CurrentFrame = { entry: string; code: string; data: string };

export type SceneAccess = {
  markers(): Promise<Map<string, string>>;
  current(): Promise<CurrentFrame | undefined>;
  read(id: string): Promise<string | undefined>;
  valid(id: string): boolean;
  authorized(ids: string[]): boolean;
  revoked(): boolean;
  released(id: string): boolean;
};

const code = /^S[1-9][0-9]{0,15}$/;
export const maxRequestBytes = 8 * 1024 * 1024;
const imageBudget = 4096;
const perRoundCap = 2;
const maxToolRounds = 2;
const convergenceRound = maxToolRounds + 1;
const providerOverheadBytes = 64 * 1024;
const unavailable = '请求的屏幕截图不可用。请明确告知用户，不能用其他截图替代。';
const limitReached = '本轮已达到查看历史截图次数上限，请不要再调用工具，直接根据已有信息回答用户并如实说明尚未查看的截图。';

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const text = (value: string): TextContent => ({ type: 'text', text: value });
const image = (data: string): ImageContent => ({ type: 'image', data, mimeType: 'image/jpeg' });
const error = (message: string): ToolResult => ({ content: [text(message)], isError: true });
const overCap = (id: string) => text('屏幕截图 ' + id + ' 超出单次最多查看 2 张上限，暂未返回。');
const missing = (id: string) => text('请求的屏幕截图 ' + id + ' 不可用。请明确告知用户，不能用其他截图替代。');
const imageBytes = (length: number) => length + 256;

type Budget = { tokens: number; bytes: number };
function fits(budget: Budget, tokens: number, size: number) {
  return budget.tokens >= tokens && budget.bytes >= size;
}
function debit(budget: Budget, tokens: number, size: number) {
  budget.tokens -= tokens;
  budget.bytes -= size;
}
function reserveRounds(budget: Budget, count: number, exchangeBytes = 0) {
  debit(budget, count * Math.max(1024, tokensForBytes(exchangeBytes)), count * Math.max(16384, exchangeBytes));
}

type Approval = { toolCallId: string; ids: Map<number, string> };
type Call = Extract<AssistantContent[number], { type: 'toolCall' }>;

function startRound(request: ModelRequest, content: AssistantContent, round: number, access: SceneAccess,
  attached: string[], budget: Budget, approvals: Map<number, Approval>) {
  const calls = content.filter(block => block.type === 'toolCall');
  if (round > convergenceRound || !calls.length || calls.some(c => c.name !== screenTool.name) ||
      new Set(calls.map(c => c.id)).size !== calls.length) throw new Error('model');
  const pending = new Map(calls.map((c, i) => [c.id, { call: c, index: request.messages.length + 1 + i }]));
  const results = new Map<string, ToolResult>();
  const seen = new Set<string>();
  let added = 0;
  const overhead = bytes(content) + 256 + calls.reduce((sum, c) =>
    sum + bytes(c.id) + 256 + Math.max(1, idsFor(c).length) * 256, 0);
  reserveRounds(budget, convergenceRound - round, overhead);
  debit(budget, tokensForBytes(overhead), overhead);

  function idsFor(call: Call) {
    return prepareScreenArgs(call.arguments).ids;
  }

  async function execute(rpc: ToolRequest, signal?: AbortSignal): Promise<ToolResult> {
    signal?.throwIfAborted();
    const item = pending.get(rpc.toolCallId);
    if (rpc.runId !== request.runId || rpc.turnId !== request.requestId || !item || item.call.argumentsError !== undefined ||
        !isDeepStrictEqual(idsFor(item.call), rpc.args.ids)) throw new Error('stale');
    pending.delete(rpc.toolCallId);
    const result = round === convergenceRound ? error(limitReached)
      : !rpc.args.ids.length ? error(unavailable) : await select(item.index, rpc, signal);
    results.set(rpc.toolCallId, result);
    return result;
  }

  async function select(index: number, { toolCallId, args }: ToolRequest, signal?: AbortSignal): Promise<ToolResult> {
    const ids = new Map<number, string>();
    const blocks: TextContent[] = [];
    for (const id of args.ids) {
      if (!code.test(id)) blocks.push(text('屏幕截图编号格式无效，不可用。'));
      else if (attached.includes(id)) blocks.push(text('屏幕截图 ' + id + ' 已在当前上下文中，无需重复查看。'));
      else if (access.released(id)) blocks.push(text('屏幕截图 ' + id + ' 已释放，不可用，不能用其他截图替代。'));
      else if (seen.has(id)) blocks.push(text('屏幕截图 ' + id + ' 重复请求，已忽略。'));
      else if (added >= perRoundCap) blocks.push(overCap(id));
      else {
        seen.add(id);
        const data = await access.read(id);
        signal?.throwIfAborted();
        if (added >= perRoundCap) blocks.push(overCap(id));
        else if (data && access.valid(id) && fits(budget, imageBudget, imageBytes(data.length))) {
          debit(budget, imageBudget, imageBytes(data.length));
          added++;
          ids.set(blocks.length, id);
          blocks.push(text('屏幕截图 ' + id));
        } else {
          blocks.push(missing(id));
        }
      }
    }
    if (ids.size) approvals.set(index, { toolCallId, ids });
    return { content: blocks, isError: !ids.size };
  }

  function continuation(next: ModelRequest) {
    if (access.revoked()) throw new Error('denied');
    const offset = request.messages.length;
    const assistant = next.messages[offset];
    if (next.runId !== request.runId || !isDeepStrictEqual(next.inputs.slice(0, request.inputs.length), request.inputs) ||
        !isDeepStrictEqual(next.messages.slice(0, offset), request.messages) ||
        assistant?.role !== 'assistant' || !('content' in assistant) || !isDeepStrictEqual(assistant.content, content)) {
      throw new Error('stale');
    }
    for (const [i, call] of calls.entries()) {
      const message = next.messages[offset + i + 1];
      const result = results.get(call.id);
      if (message?.role !== 'toolResult' || message.toolCallId !== call.id ||
          (result ? !isDeepStrictEqual(result.content, message.content) || result.isError !== message.isError
            : !call.argumentsError || !message.isError)) throw new Error('stale');
    }
    const extra = next.messages.slice(offset + 1 + calls.length);
    const steered = next.inputs.slice(request.inputs.length);
    if (extra.length !== steered.length || extra.some((m, i) => m.role !== 'user' || m.entry !== steered[i]?.entry)) {
      throw new Error('stale');
    }
    return steered.length === 0;
  }
  return { execute, continuation };
}

export function createWindowRun(spec: HomeModel) {
  const approvals = new Map<number, Approval>();
  let pending: ReturnType<typeof startRound> | undefined;
  let nextRound = 1;

  async function project(access: SceneAccess | undefined, request: ModelRequest, base: Context) {
    const hasCalls = nextRound > 1;
    const continuation = pending?.continuation(request) ?? false;
    pending = undefined;
    if (!access && (continuation || approvals.size)) throw new Error('denied');
    if (!access) return;
    const labels = await access.markers();
    const live = await access.current();
    if (access.revoked()) throw new Error('denied');
    const messages = base.messages.map((message, index) => {
      const entry = request.messages[index]?.entry;
      if (message.role !== 'user' || typeof message.content !== 'string' || !entry) return message;
      const label = labels.get(entry);
      return { ...message, content: [text(label ? label + '\n' + message.content : message.content)] };
    });
    const attached: string[] = [];
    const budget = {
      tokens: limits(spec).capacity - estimate(request.messages, request.kind, spec) - tokensForBytes(bytes([...labels.values()])) - 64,
      bytes: maxRequestBytes - providerOverheadBytes - bytes({ ...base, messages }),
    };
    const liveIndex = live && request.messages.findLastIndex(m => m.entry === live.entry && m.role === 'user');
    const target = liveIndex === undefined ? undefined : messages[liveIndex];
    if (live && target?.role === 'user' && Array.isArray(target.content)) {
      if (!fits(budget, imageBudget, imageBytes(live.data.length))) {
        if (!hasCalls) return;
      } else {
        target.content.push(image(live.data));
        attached.push(live.code);
        debit(budget, imageBudget, imageBytes(live.data.length));
      }
    }
    // Recheck against actual text sizes after steering or unusually large provider signatures.
    for (const [index, approval] of approvals) {
      const result = messages[index];
      if (result?.role !== 'toolResult' || result.toolCallId !== approval.toolCallId) throw new Error('stale');
      const blocks: (TextContent | ImageContent)[] = [];
      for (const [i, block] of result.content.entries()) {
        const id = approval.ids.get(i);
        if (!id) { blocks.push(block); continue; }
        const data = await access.read(id);
        if (access.revoked()) throw new Error('denied');
        if (!data) {
          blocks.push(access.released(id) ? text('屏幕截图 ' + id + ' 已释放，不可用。') : missing(id));
          continue;
        }
        if (!fits(budget, imageBudget, imageBytes(data.length))) {
          blocks.push(text('屏幕截图 ' + id + ' 超出上下文容量，未附图。'));
          continue;
        }
        blocks.push(block, image(data));
        attached.push(id);
        debit(budget, imageBudget, imageBytes(data.length));
      }
      messages[index] = { ...result, content: blocks };
    }
    const toolSize = bytes(screenTool);
    const toolTokens = tokensForBytes(toolSize);
    const future = { ...budget };
    reserveRounds(future, Math.max(0, convergenceRound - nextRound + 1));
    const canRecall = nextRound <= maxToolRounds && fits(future, toolTokens, toolSize);
    const margin = nextRound <= convergenceRound;
    const tools = canRecall || (hasCalls && fits(budget, toolTokens + (margin ? 512 : 0), toolSize + (margin ? 4096 : 0)));
    if (tools) debit(budget, toolTokens, toolSize);
    if (!tools && !attached.length && !hasCalls) return;
    const context: Context = { ...base, messages, tools: tools ? [screenTool] : undefined };
    return {
      context, attached, continuation,
      check() {
        if (access.revoked() || (attached.length && !access.authorized(attached))) throw new Error('denied');
      },
      begin(content: AssistantContent) {
        if (!tools || pending) throw new Error('model');
        const round = canRecall ? nextRound : Math.max(nextRound, convergenceRound);
        pending = startRound(request, content, round, access, attached, budget, approvals);
        nextRound = round + 1;
      },
    };
  }

  return {
    project,
    async execute(request: ToolRequest, signal?: AbortSignal) {
      if (!pending) throw new Error('stale');
      return pending.execute(request, signal);
    },
  };
}

export type WindowRun = ReturnType<typeof createWindowRun>;
