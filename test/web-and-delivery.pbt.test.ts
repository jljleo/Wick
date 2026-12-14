import assert from 'node:assert/strict';
import { collect, gen, property, type Gen } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';
import { extractReadableHtml, isBlockedIpAddress } from '../src/web/web-fetch-capability.ts';
import {
  collectUnreadDeliveryIds,
  createDeliveryObserver,
  projectIslandSurface,
  summarizeIslandEnvironment,
  type IslandTaskSnapshot,
} from '../src/electron/island-projector.ts';

const octet = gen.int({ min: 0, max: 255 });

propTest(
  'isBlockedIpAddress blocks loopback, RFC1918, link-local, CGNAT, and IPv4-mapped private addresses',
  property(
    gen.oneOf(
      gen.tuple(gen.constant(127), octet, octet, octet).map(o => o.join('.')),
      gen.tuple(gen.constant(10), octet, octet, octet).map(o => o.join('.')),
      gen.tuple(gen.constant(172), gen.int({ min: 16, max: 31 }), octet, octet).map(o => o.join('.')),
      gen.tuple(gen.constant(192), gen.constant(168), octet, octet).map(o => o.join('.')),
      gen.tuple(gen.constant(169), gen.constant(254), octet, octet).map(o => o.join('.')),
      gen.tuple(gen.constant(100), gen.int({ min: 64, max: 127 }), octet, octet).map(o => o.join('.')),
      gen.tuple(gen.constant(127), octet, octet, octet).map(o => `::ffff:${o.join('.')}`),
      gen.tuple(gen.constant(10), octet, octet, octet).map(o => `::ffff:${o.join('.')}`),
      gen.constantFrom('::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'not-an-ip', '255.255.255.255'),
    ),
    address => {
      assert.equal(isBlockedIpAddress(address), true, `expected private/invalid address to be blocked: ${address}`);
    },
  ),
);

propTest(
  'isBlockedIpAddress allows public IPv4 addresses',
  property(
    gen.constantFrom('1.1.1.1', '8.8.8.8', '93.184.216.34', '140.82.121.4', '172.32.0.1', '100.128.0.1'),
    address => {
      assert.equal(isBlockedIpAddress(address), false, `expected public address to be allowed: ${address}`);
    },
  ),
);

propTest(
  'extractReadableHtml bounds text length, caps links at 40, and avoids splitting surrogate pairs',
  property(
    gen.int({ min: 10, max: 500 }),
    gen.array(gen.constantFrom('hello', 'world', '中文内容', '😀🎉', 'line'), { minLength: 1, maxLength: 60 }),
    gen.int({ min: 0, max: 55 }),
    (maxChars, words, linkCount) => {
      const linksHtml = Array.from({ length: linkCount }, (_, i) =>
        i % 4 === 0
          ? `<a href="mailto:test-${i}@example.com">mail</a>`
          : `<a href="/page-${i}">Link ${i}</a>`,
      ).join('');
      const html = `<html><head><title>Test</title></head><body><p>${words.join(' ')}</p>${linksHtml}</body></html>`;
      const result = extractReadableHtml(html, 'https://example.com', maxChars);
      collect(result.truncated ? 'truncated' : 'full');
      collect(result.links.length === 40 ? 'link-capped' : 'link-under-cap');
      assert.ok(result.text.length <= maxChars, `text length ${result.text.length} exceeded ${maxChars}`);
      assert.ok(result.links.length <= 40, `links length ${result.links.length} exceeded 40`);
      for (const link of result.links) {
        assert.ok(link.url.startsWith('https://') || link.url.startsWith('http://'));
      }
      if (result.text.length > 0) {
        const lastCode = result.text.charCodeAt(result.text.length - 1);
        assert.ok(!(lastCode >= 0xd800 && lastCode <= 0xdbff), 'truncated in the middle of a UTF-16 surrogate pair');
      }
    },
  )
    .cover('truncated', 20)
    .cover('full', 20),
);

const statusGen = gen.constantFrom('idle', 'running', 'waiting', 'queued', 'succeeded', 'failed') as Gen<IslandTaskSnapshot['status']>;
const pendingGen: Gen<IslandTaskSnapshot['pending']> = gen.oneOf(
  gen.constant([] as IslandTaskSnapshot['pending']),
  gen.constant([{ approval: { approvalId: 'a-1', capability: 'desktop_click', actionSummary: 'x', targetApp: 'Notes', riskReason: 'r', phase: 'requested' as const } }] as IslandTaskSnapshot['pending']),
);
const taskGen: Gen<IslandTaskSnapshot> = gen.record({
  id: gen.constantFrom('t-home', 't-1', 't-2', 't-3'),
  title: gen.constantFrom('任务一', '任务二'),
  archivedAt: gen.oneOf(gen.constant(null), gen.constant('2026-12-11T00:00:00.000Z')),
  status: statusGen,
  pending: pendingGen,
  browserOutcomeUncertain: gen.bool(),
  latestRun: gen.constant({ id: 'run-1' } as IslandTaskSnapshot['latestRun']),
  browserOutcomeReviewedRunId: gen.oneOf(gen.constant(null), gen.constant('run-1')),
  updatedAt: gen.constantFrom('2026-12-13T08:00:00.000Z', '2026-12-13T08:01:00.000Z', '2026-12-13T08:02:00.000Z'),
  action: gen.constant('已完成'),
  error: gen.oneOf(gen.constant(null), gen.constant('执行失败')),
});

propTest(
  'projective delivery observation never reports archived or home tasks and only read-items the focused task',
  property(
    gen.array(taskGen, { minLength: 0, maxLength: 6 }),
    gen.array(taskGen, { minLength: 0, maxLength: 6 }),
    gen.bool(),
    gen.bool(),
    (prevRaw, currRaw, workbenchFocused, focusHome) => {
      const dedup = (list: IslandTaskSnapshot[]) => [...new Map(list.map(t => [t.id, t])).values()];
      const prev = dedup(prevRaw);
      const curr = dedup(currRaw);
      const homeTaskId = 't-home';
      const focusedTaskId = focusHome ? 't-home' : 't-2';

      const observer = createDeliveryObserver();
      observer.reset(prev);
      const obs = observer.observe(curr, { homeTaskId, workbenchFocused, focusedTaskId });
      const direct = collectUnreadDeliveryIds(prev, curr, homeTaskId);
      const expected = workbenchFocused ? direct.filter(id => id !== focusedTaskId) : direct;
      assert.deepEqual(obs.unreadIds, expected);
      for (const id of obs.unreadIds) {
        assert.notEqual(id, homeTaskId);
        const task = curr.find(t => t.id === id);
        assert.ok(task && !task.archivedAt);
      }

      collect(workbenchFocused ? 'workbench-focused' : 'workbench-blurred');
      collect(obs.unreadIds.length ? 'has-unread' : 'no-unread');
      const env = summarizeIslandEnvironment(curr, homeTaskId);
      const activeWork = curr.filter(t => !t.archivedAt && t.id !== homeTaskId);
      assert.equal(env.hasActiveTasks, activeWork.some(t => t.status === 'running' || t.status === 'waiting' || t.status === 'queued'));
      assert.equal(env.hasPendingIntervention, env.pendingInterventionKey !== null);

      const projection = projectIslandSurface({
        tasks: curr,
        unreadTaskIds: direct,
        focusedTaskId,
        workbenchFocused,
        homeTaskId,
        island: {
          stealth: false, desktopControlActive: false, voiceListeningActive: false,
          dragInWakeZone: false, drawerOpen: false, hovering: false,
        },
      });
      assert.equal(projection.pendingCount,
        projection.groupedQueue.approvals.length + projection.groupedQueue.deliveries.length + projection.groupedQueue.offers.length);
      assert.equal(projection.overflowCount, Math.max(0, projection.pendingCount - (projection.focusCard ? 1 : 0)));
      for (const delivery of projection.groupedQueue.deliveries) {
        assert.notEqual(delivery.taskId, homeTaskId);
        assert.ok(curr.some(task => task.id === delivery.taskId && !task.archivedAt));
        if (workbenchFocused && delivery.taskId === focusedTaskId) {
          assert.fail(`focused task ${focusedTaskId} must not stay an unread delivery`);
        }
      }
    },
  )
    .cover('workbench-focused', 30)
    .cover('workbench-blurred', 30)
    .cover('has-unread', 20)
    .cover('no-unread', 20),
);
