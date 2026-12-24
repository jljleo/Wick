import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function errorCode(error) {
  return error && typeof error === 'object' && 'code' in error ? error.code : null;
}

function parseTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value;
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) return numeric < 1e11 ? numeric * 1000 : numeric;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function toIsoTimestamp(ms) {
  return ms === null ? null : new Date(ms).toISOString();
}

function hasSecret(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function jwtExpiryMs(token) {
  if (!hasSecret(token)) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return typeof payload?.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Read-only view of data/external-agents.json; never returns raw file contents. */
export async function inspectExternalAgents(profile) {
  const file = join(profile, 'data', 'external-agents.json');
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return {
        present: false,
        codexEnabled: false,
        developerToolOrder: ['wick', 'codex'],
        warnings: ['未找到 data/external-agents.json（Codex 未连接），开发任务将由 Wick 内置任务执行。'],
      };
    }
    return {
      present: false,
      codexEnabled: false,
      developerToolOrder: ['wick', 'codex'],
      warnings: [`无法读取 data/external-agents.json：${error instanceof Error ? error.message : String(error)}`],
    };
  }
  const parsed = parseJson(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      present: true,
      codexEnabled: false,
      developerToolOrder: ['wick', 'codex'],
      warnings: ['data/external-agents.json 无法解析或格式无效，请检查该文件。'],
    };
  }
  const codexEnabled = parsed.codex?.enabled === true;
  const rawOrder = Array.isArray(parsed.developerToolOrder)
    ? parsed.developerToolOrder.filter(item => item === 'wick' || item === 'codex')
    : [];
  const developerToolOrder = rawOrder.length ? [...new Set(rawOrder)] : ['wick', 'codex'];
  const warnings = [];
  if (!codexEnabled) {
    warnings.push(`Codex 未开启（codex.enabled=false），开发工具顺位为 ${developerToolOrder.join(' > ')}；开发任务将由 Wick 内置任务执行。`);
  }
  return { present: true, codexEnabled, developerToolOrder, warnings };
}

/** Read-only credential presence/expiry check for data/pi/auth.json; never returns secret fields. */
export async function inspectPiAuth(profile, { now = Date.now() } = {}) {
  const file = join(profile, 'data', 'pi', 'auth.json');
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return { present: false, providers: [], warnings: ['未找到 data/pi/auth.json，尚未登录模型供应商。'] };
    }
    return { present: false, providers: [], warnings: [`无法读取 data/pi/auth.json：${error instanceof Error ? error.message : String(error)}`] };
  }
  const parsed = parseJson(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { present: true, providers: [], warnings: ['data/pi/auth.json 无法解析或格式无效，请重新登录。'] };
  }
  const providers = [];
  const warnings = [];
  for (const [provider, entry] of Object.entries(parsed)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      warnings.push(`供应商 ${provider} 的凭据格式无效，请重新登录。`);
      continue;
    }
    const type = typeof entry.type === 'string' ? entry.type : null;
    const hasAccess = hasSecret(entry.access) || hasSecret(entry.accessToken);
    const hasRefresh = hasSecret(entry.refresh) || hasSecret(entry.refreshToken);
    const hasApiKey = hasSecret(entry.key) || hasSecret(entry.apiKey);
    const expiresMs = parseTimestampMs(entry.expiresAt ?? entry.expires)
      ?? jwtExpiryMs(entry.access ?? entry.accessToken);
    const expired = expiresMs === null ? null : expiresMs <= now;
    const expiresAt = toIsoTimestamp(expiresMs);
    providers.push({ provider, type, hasAccess, hasRefresh, hasApiKey, expiresAt, expired });
    if (!hasAccess && !hasRefresh && !hasApiKey) {
      warnings.push(`供应商 ${provider} 的凭据缺少令牌或密钥，请重新登录。`);
    } else if (expired === true) {
      warnings.push(`供应商 ${provider} 的登录凭据已于 ${expiresAt} 过期，请重新登录。`);
    }
  }
  if (!providers.length) warnings.push('data/pi/auth.json 未包含任何供应商凭据，请先登录。');
  return { present: true, providers, warnings };
}

function tableSet(db) {
  try {
    return new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => String(row.name)));
  } catch {
    return new Set();
  }
}

function latestExternalDispatch(db, has) {
  if (!has('external_dispatches')) return null;
  try {
    const joinSessions = has('external_sessions')
      ? 'LEFT JOIN external_sessions s ON s.id=d.external_session_id'
      : '';
    const projectPath = has('external_sessions') ? 's.project_path AS projectPath' : 'NULL AS projectPath';
    const row = db.prepare(`SELECT d.id AS dispatchId, d.external_session_id AS externalSessionId,
      d.kind AS kind, d.receipt_state AS receiptState, d.delivery_mode AS deliveryMode,
      d.created_at AS createdAt, ${projectPath}
      FROM external_dispatches d ${joinSessions}
      WHERE d.kind != 'evidence_followup' ORDER BY d.rowid DESC LIMIT 1`).get();
    if (!row) return null;
    return {
      executor: 'Codex',
      at: typeof row.createdAt === 'string' ? row.createdAt : null,
      receiptState: typeof row.receiptState === 'string' ? row.receiptState : null,
      deliveryMode: typeof row.deliveryMode === 'string' ? row.deliveryMode : null,
      kind: typeof row.kind === 'string' ? row.kind : null,
      externalSessionId: typeof row.externalSessionId === 'string' ? row.externalSessionId : null,
      projectPath: typeof row.projectPath === 'string' ? row.projectPath : null,
    };
  } catch {
    return null;
  }
}

function latestWickDispatch(db, has) {
  if (!has('agent_events')) return null;
  try {
    const row = db.prepare(`SELECT id, agent_id AS agentId, at, data FROM agent_events
      WHERE json_valid(data) AND json_extract(data,'$.taskDispatch') IS NOT NULL
      ORDER BY id DESC LIMIT 1`).get();
    if (!row) return null;
    const event = parseJson(row.data);
    const dispatch = event?.taskDispatch;
    if (!dispatch || typeof dispatch !== 'object') return null;
    let outcome = null;
    if (typeof dispatch.dispatchId === 'string' && typeof row.agentId === 'string') {
      try {
        const receiptRow = db.prepare(`SELECT data FROM agent_events WHERE agent_id=? AND json_valid(data)
          AND json_extract(data,'$.dispatchReceipt.dispatchId')=? ORDER BY id DESC LIMIT 1`)
          .get(row.agentId, dispatch.dispatchId);
        const receipt = receiptRow ? parseJson(receiptRow.data)?.dispatchReceipt : null;
        if (typeof receipt?.outcome === 'string') outcome = receipt.outcome;
      } catch {
        outcome = null;
      }
    }
    return {
      executor: 'wick',
      at: typeof row.at === 'string' ? row.at : null,
      kind: typeof dispatch.kind === 'string' ? dispatch.kind : null,
      taskCount: Array.isArray(dispatch.taskIds) ? dispatch.taskIds.length : 0,
      outcome,
    };
  } catch {
    return null;
  }
}

function latestExternalSession(db, has) {
  if (!has('external_sessions')) return null;
  try {
    const row = db.prepare(`SELECT id AS externalSessionId, title, project_path AS projectPath,
      follow_state AS followState, last_known_status AS lastKnownStatus, updated_at AS updatedAt
      FROM external_sessions ORDER BY updated_at DESC, rowid DESC LIMIT 1`).get();
    if (!row) return null;
    const session = {
      externalSessionId: typeof row.externalSessionId === 'string' ? row.externalSessionId : null,
      title: typeof row.title === 'string' ? row.title : null,
      projectPath: typeof row.projectPath === 'string' ? row.projectPath : null,
      followState: typeof row.followState === 'string' ? row.followState : null,
      lastKnownStatus: typeof row.lastKnownStatus === 'string' ? row.lastKnownStatus : null,
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : null,
    };
    if (has('external_dispatches') && session.externalSessionId) {
      try {
        const receipt = db.prepare(`SELECT receipt_state AS receiptState FROM external_dispatches
          WHERE external_session_id=? ORDER BY rowid DESC LIMIT 1`).get(session.externalSessionId);
        if (typeof receipt?.receiptState === 'string') session.latestReceiptState = receipt.receiptState;
      } catch { /* optional projection */ }
    }
    return session;
  } catch {
    return null;
  }
}

function latestBackgroundTask(db, has) {
  if (!has('workspace_tasks')) return null;
  let tasks;
  try {
    tasks = db.prepare('SELECT rowid AS rowOrder, id, data FROM workspace_tasks ORDER BY rowid').all();
  } catch {
    return null;
  }
  let best = null;
  for (const row of tasks) {
    const task = parseJson(row.data);
    if (!task || typeof task !== 'object' || task.home === true) continue;
    const taskId = String(row.id);
    const sessionIds = new Set();
    if (has('task_participants')) {
      try {
        for (const participant of db.prepare('SELECT session_id AS sessionId FROM task_participants WHERE task_id=?').all(taskId)) {
          if (typeof participant.sessionId === 'string') sessionIds.add(participant.sessionId);
        }
      } catch { /* legacy fixture tables may omit participants */ }
    }
    if (typeof task.primarySessionId === 'string') sessionIds.add(task.primarySessionId);

    let latestTurn = null;
    if (sessionIds.size && has('agent_turns')) {
      const ids = [...sessionIds];
      const placeholders = ids.map(() => '?').join(',');
      try {
        const turnRow = db.prepare(`SELECT rowid AS turnOrder, id AS runId, agent_id AS sessionId, data
          FROM agent_turns WHERE agent_id IN (${placeholders}) ORDER BY rowid DESC LIMIT 1`).get(...ids);
        if (turnRow) {
          const turn = parseJson(turnRow.data);
          latestTurn = {
            turnOrder: Number(turnRow.turnOrder),
            status: typeof turn?.status === 'string' ? turn.status : null,
            startedAt: typeof turn?.startedAt === 'string' ? turn.startedAt : null,
          };
        }
      } catch { /* ignore malformed historical turn rows */ }
    }

    let approvals = 0;
    if (sessionIds.size && has('agent_events')) {
      const ids = [...sessionIds];
      const placeholders = ids.map(() => '?').join(',');
      try {
        const eventRows = db.prepare(`SELECT data FROM agent_events WHERE agent_id IN (${placeholders})
          AND json_valid(data) AND json_extract(data,'$.approval') IS NOT NULL`).all(...ids);
        const approvalIds = new Set();
        for (const eventRow of eventRows) {
          const approval = parseJson(eventRow.data)?.approval;
          if (typeof approval?.approvalId === 'string' && approval.approvalId) approvalIds.add(approval.approvalId);
        }
        approvals = approvalIds.size;
      } catch { /* optional approval history */ }
    }

    let fallbackStatus = null;
    if (typeof task.primarySessionId === 'string' && has('agents')) {
      try {
        const agentRow = db.prepare('SELECT data FROM agents WHERE id=?').get(task.primarySessionId);
        const agent = agentRow ? parseJson(agentRow.data) : null;
        if (typeof agent?.status === 'string') fallbackStatus = agent.status;
      } catch { /* ignore malformed agent record */ }
    }

    const activityMs = parseTimestampMs(latestTurn?.startedAt) ?? parseTimestampMs(task.updatedAt) ?? 0;
    const candidate = {
      taskId,
      title: typeof task.title === 'string' ? task.title : '',
      status: latestTurn?.status ?? fallbackStatus ?? 'unknown',
      latestRunStatus: latestTurn?.status ?? null,
      approvals,
      updatedAt: typeof task.updatedAt === 'string' ? task.updatedAt : null,
      activityMs,
      turnOrder: latestTurn?.turnOrder ?? -1,
      rowOrder: Number(row.rowOrder),
    };
    const better = !best
      || candidate.activityMs > best.activityMs
      || (candidate.activityMs === best.activityMs && (candidate.turnOrder > best.turnOrder
        || (candidate.turnOrder === best.turnOrder && candidate.rowOrder > best.rowOrder)));
    if (better) best = candidate;
  }
  if (!best) return null;
  const { activityMs: _activityMs, turnOrder: _turnOrder, rowOrder: _rowOrder, ...summary } = best;
  return summary;
}

/** Read-only inspection of data/tasks.sqlite for the latest home dispatch, external session and background task. */
export async function inspectLastRun(profile) {
  const file = join(profile, 'data', 'tasks.sqlite');
  const emptyResult = (message) => ({
    present: false, ok: true, empty: true, message,
    homeDispatch: null, externalSession: null, backgroundTask: null,
  });
  try {
    await access(file);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return emptyResult(`任务库不存在：${file}（暂无运行记录）。`);
    return { ...emptyResult(`无法只读访问任务库：${file}`), ok: false };
  }
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  } catch {
    return {
      present: true, ok: false, empty: false, message: `无法只读打开任务库：${file}`,
      homeDispatch: null, externalSession: null, backgroundTask: null,
    };
  }
  try {
    const tables = tableSet(db);
    const has = name => tables.has(name);
    if (!has('workspace_tasks') && !has('agent_events') && !has('external_sessions')) {
      return {
        present: true, ok: true, empty: true, message: '任务库为空：暂无运行记录。',
        homeDispatch: null, externalSession: null, backgroundTask: null,
      };
    }
    const wickDispatch = latestWickDispatch(db, has);
    const externalDispatch = latestExternalDispatch(db, has);
    let homeDispatch = null;
    if (wickDispatch || externalDispatch) {
      const candidates = [wickDispatch, externalDispatch].filter(Boolean).map(item => ({
        item, ms: parseTimestampMs(item.at) ?? -1,
      }));
      candidates.sort((left, right) => right.ms - left.ms);
      homeDispatch = { ...candidates[0].item };
    }
    const externalSession = latestExternalSession(db, has);
    const backgroundTask = latestBackgroundTask(db, has);
    const empty = !homeDispatch && !externalSession && !backgroundTask;
    return {
      present: true,
      ok: true,
      empty,
      ...(empty ? { message: '任务库为空：暂无交办、外部会话或后台任务记录。' } : {}),
      homeDispatch,
      externalSession,
      backgroundTask,
    };
  } catch (error) {
    return {
      present: true,
      ok: false,
      empty: false,
      message: `读取任务库失败：${error instanceof Error ? error.message : String(error)}`,
      homeDispatch: null,
      externalSession: null,
      backgroundTask: null,
    };
  } finally {
    db.close();
  }
}

export function formatLastRunDiagnostics(report) {
  if (!report?.ok) return report?.message ?? '无法只读读取任务库。';
  if (report.empty && report.message) return report.message;
  const lines = [];
  const dispatch = report.homeDispatch;
  if (dispatch) {
    lines.push(dispatch.executor === 'wick'
      ? `最近一次 Home 交办：执行者=wick（kind=${dispatch.kind ?? '-'}，任务数=${dispatch.taskCount ?? 0}${dispatch.outcome ? `，结果=${dispatch.outcome}` : ''}，at=${dispatch.at ?? '-'}）`
      : `最近一次 Home 交办：执行者=Codex（receiptState=${dispatch.receiptState ?? '-'}，deliveryMode=${dispatch.deliveryMode ?? '-'}，at=${dispatch.at ?? '-'}）`);
  } else {
    lines.push('最近一次 Home 交办：暂无记录。');
  }
  const session = report.externalSession;
  if (session) {
    lines.push(`最近一次外部会话：${session.title || '-'} · 状态=${session.lastKnownStatus ?? '-'} · 跟进=${session.followState ?? '-'}${session.latestReceiptState ? ` · 最新回执=${session.latestReceiptState}` : ''}`);
  } else {
    lines.push('最近一次外部会话：暂无记录。');
  }
  const task = report.backgroundTask;
  if (task) {
    lines.push(`最近一次内置后台任务：${task.title || '-'} · 最终状态=${task.status ?? '-'} · 审批次数=${task.approvals ?? 0}`);
  } else {
    lines.push('最近一次内置后台任务：暂无记录。');
  }
  return lines.join('\n');
}
