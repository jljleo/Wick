import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { classifyModelFailure, modelFailureMessage } from '../src/pi/model-failure.ts';
import { UserError } from '../src/storage/domain.ts';
import { residentWorker } from '../src/pi/resident-worker.ts';
import type { ResidentOutput } from '../src/core/agent-protocol.ts';
import type { AgentOpen } from '../src/core/agent-contract.ts';

test('BUG-0147：模型失败按认证、额度、网络、中止和未知原因分类并保留原始证据', () => {
  const cases = [
    ['HTTP 401 Unauthorized: invalid_grant', 'authentication'],
    ['429 Too Many Requests: insufficient_quota', 'quota'],
    ['fetch failed: ECONNRESET', 'network'],
    ['Request was aborted', 'aborted'],
    ['controlled failure', 'unknown'],
  ] as const;
  for (const [detail, code] of cases) {
    const failure = classifyModelFailure(detail.includes('aborted') ? 'aborted' : 'error', detail);
    assert.equal(failure.code, code);
    assert.equal(failure.detail, detail);
    assert.ok(modelFailureMessage(failure).length > 0);
  }
});

test('BUG-0147：技术详情隐藏常见凭证片段', () => {
  const failure = classifyModelFailure('error', 'HTTP 401 Bearer secret-token-value sk-proj-secret-value');
  assert.equal(failure.code, 'authentication');
  assert.doesNotMatch(failure.detail ?? '', /secret-token-value|sk-proj-secret-value/);
  assert.match(failure.detail ?? '', /\[已隐藏\]/);
});

test('模型失败优先使用中止信号与结构化诊断，文本只作回退', () => {
  assert.equal(classifyModelFailure('aborted', 'fetch failed: ECONNRESET').code, 'aborted');
  assert.equal(classifyModelFailure('error', 'provider rejected request', {
    rawStopReason: 'rate_limit',
  }).code, 'quota');
  assert.equal(classifyModelFailure('error', 'opaque provider response', {
    diagnostics: [{
      type: 'http_response',
      timestamp: Date.now(),
      details: { status: 401 },
    }],
  }).code, 'authentication');
  assert.equal(classifyModelFailure('error', 'opaque provider response', {
    diagnostics: [{
      type: 'http_response',
      timestamp: Date.now(),
      error: { code: 'ENOTFOUND' },
      details: { errorCode: 'network_error' },
    }],
  }).code, 'network');
});

test('技术详情隐藏 Basic、密钥键、AWS 凭证和 URL 查询参数', () => {
  const clientKey = ['client', 'secret'].join('_');
  const awsSecretKey = ['AWS', 'SECRET', 'ACCESS', 'KEY'].join('_');
  const awsAccessKey = ['AWS', 'ACCESS', 'KEY', 'ID'].join('_');
  const clientValue = ['fixture', 'value', 'a'].join('-');
  const awsValue = ['fixture', 'value', 'b'].join('-');
  const awsAccessValue = ['fixture', 'value', 'c'].join('-');
  const failure = classifyModelFailure('error', [
    'HTTP 401 Authorization: Basic basic-secret-value',
    `${clientKey}=${clientValue}`,
    `${awsSecretKey}=${awsValue}`,
    `${awsAccessKey}=${awsAccessValue}`,
    'https://example.test/callback?key=query-secret&state=ok',
    'monkey=banana',
  ].join(' '));
  assert.doesNotMatch(failure.detail ?? '', /basic-secret-value|fixture-value-[abc]|query-secret/);
  assert.match(failure.detail ?? '', /state=ok/);
  assert.match(failure.detail ?? '', /monkey=banana/);
});

test('BUG-0147：SDK 本地认证凭证解析失败归入认证，而不是未知模型错误', () => {
  const failure = classifyModelFailure('error', 'Failed to extract accountId from token');
  assert.equal(failure.code, 'authentication');
  assert.equal(failure.detail, 'Failed to extract accountId from token');
});

type TurnFailure = Error | { abort: true };

// Drives the resident worker seam exactly as the host does: open a session, run one turn, collect output.
async function runTurnThroughWorker(fail: TurnFailure) {
  const output: ResidentOutput[] = [];
  const agentOpen: AgentOpen = {
    agentId: randomUUID(), cwd: '/tmp/cwd', directory: '/tmp/agent', sessionDirectory: '/tmp/sessions',
    sessionFile: null, instructions: '',
    settings: { provider: 'fixture', model: 'model', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
  };
  const worker = residentWorker(message => output.push(message), () => {}, async () => ({
    sessionFile: '/tmp/sessions/session.jsonl',
    async run(input) {
      if ('abort' in fail) {
        input.signal.addEventListener('abort', () => {}, { once: true });
        await new Promise(resolve => input.signal.addEventListener('abort', resolve, { once: true }));
        throw new UserError('Agent 运行已停止或超时。');
      }
      throw fail;
    },
    async close() {},
  }));
  await worker.receive({ kind: 'agent_open', input: agentOpen });
  const runId = randomUUID();
  await worker.receive({ kind: 'agent_turn', runId, text: '验证模型失败分类', maxTurns: 16 });
  if ('abort' in fail) await worker.receive({ kind: 'agent_cancel', runId });
  for (let attempt = 0; attempt < 400; attempt++) {
    const error = output.find((message): message is Extract<ResidentOutput, { kind: 'agent_error' }> =>
      message.kind === 'agent_error' && message.runId === runId);
    if (error) return error;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error(`没有收到执行失败输出：${JSON.stringify(output)}`);
}

test('BUG-0147：只有模型失败或未知运行异常进入模型恢复，普通 UserError 不误标', async () => {
  const modelFailure = { code: 'authentication' as const, detail: 'OAuth refresh failed: invalid_grant' };
  const authentication = await runTurnThroughWorker(new UserError('认证失败', 400, modelFailure));
  assert.deepEqual(authentication.failure, modelFailure);
  const plain = await runTurnThroughWorker(new UserError('Agent 达到推理轮数上限，结果未被接受。'));
  assert.equal(plain.failure, undefined);
  assert.equal(plain.error, 'Agent 达到推理轮数上限，结果未被接受。');
  const unknown = await runTurnThroughWorker(new Error('unexpected runtime defect'));
  assert.equal(unknown.failure?.code, 'unknown');
  const aborted = await runTurnThroughWorker({ abort: true });
  assert.equal(aborted.failure?.code, 'aborted');
});

test('BUG-0147：常驻会话 worker 将认证、额度与网络异常分类后回报宿主', async () => {
  const cases = [
    [new Error('HTTP 401 Unauthorized: invalid_grant'), 'authentication'],
    [new Error('429 Too Many Requests: insufficient_quota'), 'quota'],
    [new Error('fetch failed: ECONNRESET'), 'network'],
  ] as const;
  for (const [error, code] of cases) {
    const output = await runTurnThroughWorker(error);
    assert.equal(output.failure?.code, code, error.message);
    assert.equal(output.error, modelFailureMessage(output.failure!));
  }
});

test('S01-6 & S01-10：residentWorker close() 等待打开中的会话且截断超长 error，Pi 控制协议拒绝未知字段', async () => {
  const { piWorkerOutputSchema } = await import('../src/pi/pi-contract.ts');
  assert.equal(piWorkerOutputSchema.safeParse({ kind: 'done', extra: 1 }).success, false);
  assert.equal(piWorkerOutputSchema.safeParse({
    kind: 'catalog',
    catalog: [{ id: 'p', name: 'P', authTypes: [], models: [], configured: true, extra: 1 }],
  }).success, false);

  const output: ResidentOutput[] = [];
  let exited = false;
  let closedSession = false;
  let releaseOpen!: () => void;
  const openGate = new Promise<void>(resolve => { releaseOpen = resolve; });
  const worker = residentWorker(
    message => output.push(message),
    () => { exited = true; },
    async () => {
      await openGate;
      return {
        sessionFile: '/tmp/sessions/session.jsonl',
        async run() { return { text: 'ok' }; },
        async close() { closedSession = true; },
      };
    },
  );
  const openReq = worker.receive({
    kind: 'agent_open',
    input: {
      agentId: randomUUID(), cwd: '/tmp/cwd', directory: '/tmp/agent', sessionDirectory: '/tmp/sessions',
      sessionFile: null, instructions: '',
      settings: { provider: 'fixture', model: 'model', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
    },
  });
  const closeReq = worker.receive({ kind: 'agent_close' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(exited, false, '打开会话未落定前不得提前 exit');
  releaseOpen();
  await Promise.all([openReq, closeReq]);
  assert.equal(closedSession, true);
  assert.equal(exited, true);

  const longErrorOutput = await runTurnThroughWorker(new UserError('x'.repeat(1500)));
  assert.equal(longErrorOutput.error.length, 1000);
});
