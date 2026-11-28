import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyModelFailure, modelFailureMessage } from '../src/pi/model-failure.ts';
import { UserError } from '../src/storage/domain.ts';
import { failureForTurnError } from '../src/pi/resident-worker.ts';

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

test('BUG-0147：只有模型失败或未知运行异常进入模型恢复，普通 UserError 不误标', () => {
  const modelFailure = { code: 'authentication' as const, detail: 'OAuth refresh failed: invalid_grant' };
  assert.deepEqual(failureForTurnError(new UserError('认证失败', 400, modelFailure), false), modelFailure);
  assert.equal(failureForTurnError(new UserError('Agent 达到推理轮数上限，结果未被接受。'), false), null);
  assert.equal(failureForTurnError(new UserError('Agent 没有返回有效回复。'), false), null);
  assert.equal(failureForTurnError(new Error('unexpected runtime defect'), false)?.code, 'unknown');
  assert.equal(failureForTurnError(new UserError('Agent 运行已停止或超时。'), true)?.code, 'aborted');
});
