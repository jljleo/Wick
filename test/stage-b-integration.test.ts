import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createMcpIpcPort } from '../src/electron/host-app.ts';
import { McpConfigStore } from '../src/mcp/mcp-store.ts';
import { McpPool } from '../src/mcp/mcp-pool.ts';
import { SkillRegistry } from '../src/local/skill-registry.ts';
import { LocalCapabilitiesPreferences } from '../src/local/local-preferences.ts';
import { SeatbeltSandbox } from '../src/local/seatbelt-profile.ts';
import { FakeRuntime, fixture } from './agent-fixture.ts';

const STDIO_FIXTURE = join(process.cwd(), 'test', 'fixtures', 'mcp-stdio-server.mjs');
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function until(predicate: () => boolean | Promise<boolean>, label: string, attempts = 400): Promise<void> {
  for (let index = 0; index < attempts; index += 1) {
    if (await predicate()) return;
    await sleep(25);
  }
  throw new Error(`timed out: ${label}`);
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const safeStorage = () => ({
  isEncryptionAvailable: () => true,
  encryptString: (plain: string) => Buffer.from(plain),
  decryptString: (encrypted: Buffer) => encrypted.toString('utf8'),
});

async function lines(file: string): Promise<string[]> {
  return (await readFile(file, 'utf8').catch(() => ''))
    .split('\n').map(line => line.trim()).filter(Boolean);
}

test('Stage B 跨能力全链路：Home 文档 Context → Task 技能/授权/命令/MCP → 恢复 → shutdown 释放', { skip: process.platform !== 'darwin' && 'requires macOS Seatbelt' }, async () => {
  let projects = '';
  let skills!: SkillRegistry;
  let mcpStore!: McpConfigStore;
  let pool!: McpPool;
  const turns: string[] = [];
  const homeReads: string[] = [];
  const homeContexts: string[] = [];

  const runtime = new FakeRuntime(async (turn, open) => {
    turns.push(`${open.role}:${turn.text}`);
    if (open.role === 'home') {
      homeContexts.push(turn.contextPrompt ?? '');
      const doc = join(docPath, 'brief.md');
      const read = await turn.onPeerAction({
        kind: 'capability', capability: 'local_files',
        action: { name: 'fs_read', path: doc },
      }) as { data?: { content?: string } };
      homeReads.push(read.data?.content ?? '');
      await turn.onPeerAction({
        kind: 'dispatch_tasks', taskKind: 'general',
        tasks: [{ title: '整理项目简报', prompt: '加载 project-notes 技能并整理附带的简报。' }],
      });
      return { text: '已派发后台任务。' };
    }
    if (turn.text.includes('长命令')) {
      await turn.onPeerAction({
        kind: 'capability', capability: 'command',
        action: { name: 'run_command', command: 'echo $$ > long.pid; sleep 30', shell: true },
      });
      return { text: '长命令完成。' };
    }

    const skill = await turn.onPeerAction({
      kind: 'capability', capability: 'skill',
      action: { skillId: 'project-notes', resourcePath: 'references/guide.md' },
    }) as { data?: { content?: string } };
    assert.match(skill.data?.content ?? '', /参考资料正文/);

    const target = join(projects, 'report.md');
    const first = await turn.onPeerAction({
      kind: 'capability', capability: 'local_files',
      action: { name: 'fs_write', path: target, content: '第一次修改' },
    }) as { ok?: boolean };
    assert.equal(first.ok, true);
    const second = await turn.onPeerAction({
      kind: 'capability', capability: 'local_files',
      action: { name: 'fs_edit', path: target, oldText: '第一次修改', newText: '第二次修改' },
    }) as { ok?: boolean };
    assert.equal(second.ok, true);

    const command = await turn.onPeerAction({
      kind: 'capability', capability: 'command',
      action: {
        name: 'run_command', shell: true,
        command: 'printf "%s" "seatbelt-artifact" > command-output.txt',
      },
    }) as { data?: { exitCode?: number | null; output?: string } };
    assert.equal(command.data?.exitCode, 0);

    const read = await turn.onPeerAction({
      kind: 'capability', capability: 'mcp',
      action: { toolName: 'mcp__stdio_fixture__read_echo', arguments: { text: 'task-read' } },
    }) as { ok?: boolean };
    assert.equal(read.ok, true);
    const write = await turn.onPeerAction({
      kind: 'capability', capability: 'mcp',
      action: { toolName: 'mcp__stdio_fixture__write_echo', arguments: { text: 'task-write' } },
    }) as { ok?: boolean };
    assert.equal(write.ok, true);
    return { text: '已完成技能、授权写入、命令与 MCP 调用。' };
  });

  let docPath = '';
  const f = await fixture(runtime, 600000, {
    local: true,
    command: true,
    commandSandbox: new SeatbeltSandbox(),
    skills: ({ data }) => {
      skills = new SkillRegistry({ dataDirectory: data, preferences: new LocalCapabilitiesPreferences(data) });
      return skills;
    },
    mcp: ({ data }) => {
      mcpStore = new McpConfigStore(data, safeStorage());
      pool = new McpPool({});
      return { store: mcpStore, pool };
    },
  });

  docPath = f.repo;
  projects = join(f.root, 'Projects', 'demo');
  const externalSkills = join(f.root, 'external-skills');
  const marker = join(f.root, 'mcp-logs');
  const startLog = join(marker, 'starts.log');
  const callLog = join(marker, 'calls.log');
  const approvals: Array<{ capability: string; summary: string; grantScopeOptions?: readonly string[] }> = [];
  let answered = new Set<string>();
  let stopDriver = false;
  const driver = (async () => {
    while (!stopDriver) {
      for (const event of f.store.agents.pending()) {
        const approval = event.approval;
        if (!approval || approval.phase !== 'requested' || answered.has(approval.approvalId)) continue;
        const member = f.store.workspace.forSession(event.agentId);
        if (!member) continue;
        answered.add(approval.approvalId);
        approvals.push({
          capability: approval.capability,
          summary: approval.actionSummary,
          ...(approval.grantScopeOptions ? { grantScopeOptions: approval.grantScopeOptions } : {}),
        });
        try {
          await f.lead.answerTaskApproval({
            taskId: member.taskId, sessionId: event.agentId, approvalId: approval.approvalId, approved: true,
            ...(approval.grantScopeOptions?.includes('task') ? { grantScope: 'task' as const } : {}),
          });
        } catch {
          // Host shutdown may cancel a pending card just before the driver answers; the capability
          // must still settle through its own abort path, which the assertions below prove.
        }
      }
      await sleep(10);
    }
  })();

  try {
    assert.equal((await new SeatbeltSandbox().status()).available, true, '真实 Seatbelt 沙箱在 macOS 上必须可用');
    await mkdir(marker, { recursive: true });
    await mkdir(projects, { recursive: true });
    await mkdir(externalSkills, { recursive: true });
    await mkdir(join(externalSkills, 'project-notes', 'references'), { recursive: true });
    await writeFile(join(externalSkills, 'project-notes', 'SKILL.md'), [
      '---', 'id: project-notes', 'name: 项目笔记整理', 'description: 把项目简报整理成结构化纪要。', '---', '',
      '先核对事实，再输出纪要。', '',
    ].join('\n'));
    await writeFile(join(externalSkills, 'project-notes', 'references', 'guide.md'), '参考资料正文。\n');
    await skills.addExternalDirs([externalSkills]);
    await skills.refresh();

    const target = join(projects, 'report.md');
    await writeFile(target, '原始版本');

    await mcpStore.load();
    const server = await mcpStore.upsert({
      name: 'Stdio Fixture',
      transport: { transport: 'stdio', command: process.execPath, args: [STDIO_FIXTURE] },
      env: { MCP_FIXTURE_START_LOG: startLog, MCP_FIXTURE_CALL_LOG: callLog },
    });
    const mcpIpc = createMcpIpcPort({ store: mcpStore, pool });
    const preview = await mcpIpc.test(server.id);
    await mcpIpc.trustEnable(server.id, preview.fingerprint);

    const doc = join(docPath, 'brief.md');
    await writeFile(doc, '第一行：项目背景\n第二行：本周结论\n');
    const staged = await f.local!.stage({ scope: 'companion', paths: [doc] });
    assert.equal(staged.items.length, 1);
    const contextId = staged.items[0]!.id;
    const canonicalDoc = await realpath(doc);

    const sent = await f.lead.sendHomeMessage({
      text: '请阅读附带的简报并派发后台整理。', stagedFileContextIds: [contextId],
    });
    const taskId = sent.dispatchedTaskIds[0];
    assert.ok(taskId, 'Home 必须派发一个后台 Task');
    const taskSessionId = f.store.workspace.task(taskId).primarySessionId;
    await f.lead.wait(taskSessionId);
    const receipt = sent.receipts[0]!;
    assert.equal(receipt.outcome, 'accepted');
    assert.equal(receipt.sessionId, taskSessionId);
    assert.ok(receipt.runId);
    const evidence = f.lead.readTaskOutcome(taskId, { sessionId: taskSessionId, runId: receipt.runId }).runEvidence;
    assert.equal(evidence?.runId, receipt.runId);
    assert.ok(evidence?.artifacts.some(item => item.kind === 'file'));

    assert.match(homeReads[0] ?? '', /第二行：本周结论/);
    assert.match(homeContexts[0] ?? '', new RegExp(canonicalDoc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(turns[0] ?? '', /^home:/);
    assert.ok(turns.some(turn => turn.startsWith('task:')), '后台 Task 必须真实执行');

    const homeEvents = f.store.agents.events([f.store.workspace.home()!.primarySessionId]);
    const dispatch = homeEvents.find(event => event.taskDispatch?.kind === 'spawned')?.taskDispatch;
    assert.deepEqual(dispatch?.sourceFileContextIds, [contextId]);
    assert.deepEqual(dispatch?.taskIds, [taskId]);

    const taskEvents = f.store.agents.events([taskSessionId]);
    const taskTurn = taskEvents.find(event => event.fileContext)?.fileContext;
    assert.ok(taskTurn?.items.some(item => item.id === contextId), '文件 Context 必须透传给后台 Task');
    assert.ok(taskEvents.some(event => event.localFileAction?.action === 'write'));
    assert.ok(taskEvents.some(event => event.localFileAction?.action === 'edit'));

    assert.equal(await readFile(target, 'utf8'), '第二次修改');
    const backupRoot = join(f.root, 'data', 'backups', taskId);
    const backupNames = await readdir(backupRoot);
    const metadataName = backupNames.find(name => name.endsWith('.json'));
    assert.ok(metadataName, '首次覆写必须自动生成改前快照');
    const backup = JSON.parse(await readFile(join(backupRoot, metadataName), 'utf8')) as {
      backupId: string; canonicalPath: string;
    };
    assert.equal(await readFile(join(backupRoot, backupNames.find(name => name.endsWith('.orig'))!), 'utf8'), '原始版本');
    assert.equal((await f.local!.getState()).folderGrants.length, 0, '仅本次任务授权不得持久化');

    const artifactRoot = join(f.root, 'data', 'artifacts', taskId);
    assert.equal(await readFile(join(artifactRoot, 'command-output.txt'), 'utf8'), 'seatbelt-artifact');
    const commandEvent = taskEvents.find(event => event.commandAction?.tier === 2);
    assert.equal(commandEvent?.commandAction?.exitCode, 0);
    assert.equal(commandEvent?.commandAction?.network, false);

    assert.equal((await lines(callLog)).filter(line => line === 'read_echo').length, 1);
    assert.equal((await lines(callLog)).filter(line => line === 'write_echo').length, 1);
    assert.ok(taskEvents.some(event => event.mcpAction?.toolName === 'read_echo' && event.mcpAction.outcome === 'completed'));
    assert.ok(taskEvents.some(event => event.mcpAction?.toolName === 'write_echo' && event.mcpAction.outcome === 'completed'));

    const capabilitySet = new Set(approvals.map(item => item.capability));
    assert.deepEqual(capabilitySet, new Set(['local_files', 'command', 'mcp']), `审批能力覆盖: ${JSON.stringify(approvals)}`);
    const folderApproval = approvals.find(item => item.capability === 'local_files');
    assert.deepEqual(folderApproval?.grantScopeOptions, ['task', 'persistent']);
    const approvedEvents = f.store.agents.events([taskSessionId]).filter(event => event.approval?.phase === 'approved');
    assert.equal(approvedEvents.filter(event => event.approval?.capability === 'local_files' && event.approval.grantedScope === 'task').length, 1);

    const restored = await f.lead.restoreLocalFileBackup({ taskId, backupId: backup.backupId });
    assert.equal(restored.path, backup.canonicalPath);
    assert.equal(await readFile(target, 'utf8'), '原始版本');
    assert.ok(f.store.agents.events([taskSessionId]).some(event =>
      event.localFileAction?.action === 'restore' && event.localFileAction.absolutePath === backup.canonicalPath));

    assert.equal(pool.activePids().length, 1, 'MCP 调用后必须恰好持有一条共享连接');
    answered = new Set<string>();

    f.lead.sendTaskMessage({ taskId, text: '运行长命令' });
    const longPidFile = join(artifactRoot, 'long.pid');
    await until(async () => (await readFile(longPidFile, 'utf8').catch(() => '')).trim().length > 0, 'long command pid');
    const longPid = Number((await readFile(longPidFile, 'utf8')).trim());
    assert.equal(pidAlive(longPid), true, '长命令必须在 shutdown 前存活');
    const mcpPid = pool.activePids()[0]!;

    await f.lead.shutdown();
    stopDriver = true;
    await driver;
    await until(() => !pidAlive(longPid), 'long command process exit');
    await until(() => !pidAlive(mcpPid), 'MCP stdio child exit');
    assert.equal(pool.connectedCount(), 0);
    assert.equal(pool.activePids().length, 0);
  } finally {
    stopDriver = true;
    await driver.catch(() => {});
    await f.close();
  }
});
