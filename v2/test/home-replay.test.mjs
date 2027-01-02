import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { stream as responses } from '@earendil-works/pi-ai/api/openai-responses';
import { stream as anthropic } from '@earendil-works/pi-ai/api/anthropic-messages';
import { stream as bedrock } from '@earendil-works/pi-ai/api/bedrock-converse-stream';
import { OPENAI_MODELS } from '@earendil-works/pi-ai/providers/openai.models';
import { ANTHROPIC_MODELS } from '@earendil-works/pi-ai/providers/anthropic.models';
import { AMAZON_BEDROCK_MODELS } from '@earendil-works/pi-ai/providers/amazon-bedrock.models';
import { estimate } from '../core/budget.ts';
import { transcript } from '../core/home-protocol.ts';
import { createVoiceScenes } from '../main/voice-scenes.ts';
import { visibleMessages } from '../pi/compaction.ts';
import { describeModel, infer } from '../pi/inference.ts';
import { createWindowRun } from '../pi/voice-windows.ts';

const openai = OPENAI_MODELS['gpt-5.4'];
const claude = ANTHROPIC_MODELS['claude-sonnet-4-6'];
const aws = AMAZON_BEDROCK_MODELS['anthropic.claude-sonnet-4-6'];
const adapters = { [openai.api]: responses, [claude.api]: anthropic, [aws.api]: bedrock };
const specFor = model => describeModel({ providerId: model.provider, modelId: model.id }, model, 'api_key');
const scenes = () => createVoiceScenes({ allowed: () => true, capture: async () => 'YWJj' });
const input = { id: randomUUID(), entry: 'current' };
const user = { role: 'user', text: '继续', entry: input.entry };
const request = messages => ({ kind: 'answer', requestId: randomUUID(), runId: randomUUID(), inputs: [input], messages });

function exchange(model, id, thinkingSignature) {
  return [
    { role: 'user', content: '看第一张' },
    { role: 'assistant', api: model.api, model: model.provider + '/' + model.id, content: [
      { type: 'thinking', thinking: 'private-reasoning', thinkingSignature },
      { type: 'text', text: '我来查看' },
      { type: 'toolCall', name: 'view_screen', arguments: { ids: ['S1'] }, id },
    ] },
    { role: 'toolResult', toolName: 'view_screen', toolCallId: id, isError: false,
      content: [{ type: 'text', text: '屏幕截图 S1' }] },
  ];
}

async function build(model, turn, spec = specFor(model), windows, access) {
  let payload, context;
  const runtime = {
    streamSimple(selected, outgoing, options) {
      context = outgoing;
      return adapters[model.api](selected, outgoing, {
        ...options, fetch: model.api === aws.api ? undefined : options.fetch, apiKey: 'fixture', region: 'us-east-1',
        onPayload(value) {
          payload = value;
          throw new Error('payload captured');
        },
      });
    },
  };
  await assert.rejects(infer(runtime, model, spec, 'api_key', turn, {
    signal: new AbortController().signal, beforeSend() {}, record() {}, windows, access,
  }), /payload captured/);
  return { payload, context };
}

test('Anthropic signatures are never parsed as Responses reasoning, even for legacy transcripts', async () => {
  for (const source of [claude, undefined]) {
    const messages = visibleMessages(exchange(claude, 'toolu_123', 'YWJjZA=='));
    if (!source) { delete messages[1].api; delete messages[1].model; }
    const turn = request(transcript.parse([...messages, user]));
    const { payload } = await build(openai, turn, specFor(openai), createWindowRun(specFor(openai)), scenes().open(turn));
    assert.doesNotMatch(JSON.stringify(payload.input), /YWJjZA|private-reasoning/);
    const call = payload.input.find(m => m.type === 'function_call');
    assert.ok(call.call_id);
    assert.equal(payload.input.find(m => m.type === 'function_call_output').call_id, call.call_id);
  }
});

test('Anthropic normalizes Responses call and result IDs and replays only its own signed thinking', async () => {
  for (const source of [openai, { ...claude, id: 'other' }, claude]) {
    const same = source === claude;
    const messages = visibleMessages(exchange(source, same ? 'toolu_123' : 'call_123|fc_456',
      same ? 'YWJjZA==' : '{"type":"reasoning","id":"rs_1"}'));
    const turn = request(transcript.parse([...messages, user]));
    const { payload } = await build(claude, turn, specFor(claude), createWindowRun(specFor(claude)), scenes().open(turn));
    const blocks = payload.messages.flatMap(m => m.content);
    const call = blocks.find(c => c.type === 'tool_use');
    assert.match(call.id, /^[a-zA-Z0-9_-]+$/);
    assert.equal(blocks.find(c => c.type === 'tool_result').tool_use_id, call.id);
    assert.equal(JSON.stringify(blocks).includes('private-reasoning'), same);
    assert.equal(messages[1].model, source.provider + '/' + source.id);
    assert.equal(messages[1].api, source.api);
  }
});

test('compaction refuses non-text and extended tool result blocks before replay', () => {
  const result = exchange(claude, 'id', 'sig').at(-1);
  for (const block of [{ type: 'image', data: 'pixels' }, { type: 'text', text: 'ok', data: 'pixels' }]) {
    assert.throws(() => visibleMessages([{ ...result, content: [block] }]));
  }
  assert.throws(() => visibleMessages([{ ...result, isError: 'no' }]));
});

function assertPlain({ payload, context }) {
  assert.ok(!context.tools?.length);
  assert.doesNotMatch(JSON.stringify(context.messages), /"toolCall"|"toolResult"/);
  assert.ok(!payload.tools?.length && !payload.toolConfig);
  assert.deepEqual(payload.messages.map(m => m.role), ['user', 'assistant', 'user']);
  assert.doesNotMatch(JSON.stringify(payload.messages), /tool_use|tool_result|toolUse|toolResult|private-reasoning/);
  assert.match(JSON.stringify(payload.messages), /我来查看.*屏幕截图 S1.*继续/);
}

for (const model of [claude, aws]) {
  test(model.api + ' omits all tool blocks when replaying history without tools', async () => {
    const turn = request([...visibleMessages(exchange(openai, 'call_123|fc_456', '{}')), user]);
    assertPlain(await build({ ...model, input: ['text'] }, turn));
    assertPlain(await build(model, turn, specFor(model), createWindowRun(specFor(model))));
    assertPlain(await build(model, { ...turn, kind: 'handoff' }));
    turn.messages[1].content = turn.messages[1].content.filter(c => c.type === 'toolCall');
    const { payload } = await build(model, turn);
    assert.deepEqual(payload.messages.map(m => m.role), ['user']);
    assert.match(JSON.stringify(payload.messages), /看第一张.*屏幕截图 S1.*继续/);
  });

  test(model.api + ' keeps approved images as user content when steer leaves no room for tools', async () => {
    const book = scenes();
    const turn = request([{ role: 'user', text: '回查', entry: input.entry }]);
    book.attach(book.begin(), 'old', 'previous', 1);
    const spec = { ...specFor(model), contextWindow: 20000 };
    const run = createWindowRun(spec);
    const step = await run.project(book.open(turn), turn, { messages: [{ role: 'user', content: '回查' }] });
    const assistant = visibleMessages(exchange(model, 'read', 'YWJjZA=='))[1];
    step.begin(assistant.content);
    const result = await run.execute({ runId: turn.runId, turnId: turn.requestId, toolCallId: 'read', args: { ids: ['S1'] } });
    const next = { ...turn, requestId: randomUUID(), inputs: [input, { id: randomUUID(), entry: 'steer' }],
      messages: [...turn.messages, assistant, { role: 'toolResult', toolName: 'view_screen', toolCallId: 'read', ...result },
        { ...user, entry: 'steer' }] };
    next.messages.at(-1).text += '补'.repeat(spec.contextWindow - spec.maxTokens - estimate(next.messages, 'answer') - 4096 - 85);
    const sent = await build(model, next, spec, run, book.open(next));
    assertPlain(sent);
    assert.ok(sent.context.messages.some(m => m.role === 'user' && Array.isArray(m.content) && m.content.some(c => c.data === 'YWJj')));
    assert.match(JSON.stringify(sent.payload.messages), /image/);
  });
}
