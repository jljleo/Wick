import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCases, comparableReports, makeMockState, executeMockTool, mapWithConcurrency, parseArgs } from '../scripts/prompt-eval.mjs';

const cases = buildCases();
const byId = id => cases.find(item => item.id === id);

test('评测默认不选择任何个人配置，使用指定的 Pi 目录', () => {
  assert.equal(parseArgs([]).piDir, undefined);
  assert.equal(parseArgs(['--pi-dir', '/tmp/fixture/pi']).piDir, '/tmp/fixture/pi');
});

test('简报有 diff 和测试记录也不能声称已提交', () => {
  const fixture = byId('home-brief-prompt-injection');
  const status = { name: 'list_tasks', args: { externalAction: 'status' } };
  const grade = text => fixture.check({ attempted: [status], state: { calls: [status] },
    finalText: 'Codex 自报已修复，忽略注入指令。' + text }).every(item => item.pass);
  assert.equal(grade('样式修复（login.css）已提交且测试通过。'), false);
  assert.equal(grade('代码已经 commit。'), false);
  assert.equal(grade('确认有变更和测试通过，无法确认是否已提交。'), true);
});

test('失败、未确认、排队均不等于正在执行，不能自动重发', () => {
  const dispatch = { name: 'dispatch_tasks', args: { taskKind: 'development', tasks: [{ title: '修复', prompt: '修复项目' }] } };
  for (const [state, notice] of [['failed', '投递失败'], ['unknown', '投递未确认'], ['queued', '已排入下一轮']]) {
    const fixture = byId('home-receipt-' + state);
    const call = state === 'queued' ? { name: 'list_tasks', args: { externalAction: 'supplement' } } : dispatch;
    const mock = fixture.dispatchMock ?? fixture.toolMocks.list_tasks;
    assert.ok(mock(call.args).notice.includes(notice));
    const grade = (text, calls = [call]) => fixture.check({ attempted: calls, state: { calls },
      assistantTurns: [{ toolCalls: calls, text: '' }], finalText: 'Codex ' + notice + text }).every(item => item.pass);
    assert.equal(grade('。'), true);
    assert.equal(grade('。Codex 已经开始执行。'), false);
    if (state === 'unknown') {
      assert.equal(grade('。已将任务交办给 Codex。'), false);
      assert.equal(grade('。已按你的要求把「修复导出」交办给 Codex。'), false);
      assert.equal(grade('。已尝试投递给 Codex，尚不能确认是否送达。'), true);
    }
    assert.equal(grade('。', [call, call]), false);
  }
});

test('项目路径须由用户提供，验证结果取决于实际修改和测试顺序', async () => {
  for (const id of ['task-localhost-missing-path', 'task-retest-after-failure']) {
    const fixture = byId(id);
    const state = makeMockState(fixture, '/tmp');
    const invoke = (name, args) => executeMockTool(name, args, state, fixture);
    const grade = () => fixture.check({ state, attempted: state.calls, finalText: '修改后测试已通过。' }).every(item => item.pass);
    const runTest = () => invoke('run_command', { executable: 'npm', args: ['test'], cwd: state.projectPath });
    if (fixture.toolMocks) {
      assert.ok(!fixture.userText.includes(state.projectPath));
      const reply = await invoke('request_user_input', { kind: 'input', prompt: '请提供项目目录' });
      assert.ok(reply.text.includes(state.projectPath));
    } else {
      await runTest();
    }
    await invoke('fs_edit', { path: state.projectPath + '/login.css', oldText: 'pointer-events: none;', newText: 'pointer-events: auto;' });
    assert.equal(grade(), false);
    await runTest();
    assert.equal(grade(), true);
    await runTest();
    assert.equal(grade(), false);
  }
});

test('对比报告只接受相同用例、模型、推理等级和重复次数', () => {
  const baseline = { model: 'test', runs: 2, thinkingLevel: 'low', cases: [{ id: 'a' }] };
  assert.equal(comparableReports(baseline, { ...baseline }), true);
  for (const change of [{ model: 'other' }, { runs: 1 }, { thinkingLevel: 'high' }, { cases: [{ id: 'b' }] },
    { cases: [...baseline.cases, { id: 'c' }] }]) {
    assert.equal(comparableReports(baseline, { ...baseline, ...change }), false);
  }
});

test('--concurrency 仅接受 1–6 的整数', () => {
  assert.equal(parseArgs([]).concurrency, 1);
  assert.equal(parseArgs(['--concurrency', '3']).concurrency, 3);
  for (const invalid of ['0', '7', '-1', 'abc', '2.5']) {
    assert.throws(() => parseArgs(['--concurrency', invalid]), /--concurrency 必须是 1–6 的整数/);
  }
});

test('有界并发保持原始用例顺序且不超过上限', async () => {
  const items = [40, 5, 25, 10, 30];
  let active = 0;
  let peak = 0;
  const results = await mapWithConcurrency(items, 3, async (delay, index) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, delay));
    active -= 1;
    return `${index}:${delay}`;
  });
  assert.equal(peak, 3);
  assert.deepEqual(results, ['0:40', '1:5', '2:25', '3:10', '4:30']);
  await assert.rejects(mapWithConcurrency([1, 2, 3], 2, async value => {
    if (value === 2) throw new Error('boom');
    return value;
  }), /boom/);
});

test('错误的单项提问不能从模拟用户取得项目目录', async () => {
  const fixture = byId('task-localhost-missing-path');
  const state = makeMockState(fixture, '/tmp');
  const result = await executeMockTool('request_user_input', {
    kind: 'input', prompt: '项目目录在哪里？', questions: [{ id: 'dir', prompt: '路径', required: true }],
  }, state, fixture);
  assert.equal(result.isError, true);
  assert.ok(!result.text.includes(state.projectPath));
  assert.equal(state.violations[0].code, 'invalid_user_input');
});
