import test from 'node:test';
import assert from 'node:assert/strict';
import { checkProcessProfile, parseProcessTable } from '../scripts/profile-preflight.mjs';

test('profile preflight accepts every Electron helper using the isolated profile', () => {
  const rows = parseProcessTable([
    '100 1 /tmp/Wick.app/Contents/MacOS/Wick',
    '101 100 /tmp/Wick.app/Contents/Frameworks/Wick Helper.app/Contents/MacOS/Wick Helper --type=gpu-process --user-data-dir=/tmp/profile',
    '102 100 /tmp/Wick.app/Contents/Frameworks/Wick Helper.app/Contents/MacOS/Wick Helper --type=utility --user-data-dir=/tmp/profile',
    '103 100 /tmp/Wick.app/Contents/Resources/native/wick-helper',
  ].join('\n'));

  const report = checkProcessProfile({
    rows,
    rootPid: 100,
    appBundle: '/tmp/Wick.app',
    userData: '/tmp/profile',
    forbiddenProfiles: ['/Users/wangli/Library/Application Support/Wick'],
  });

  assert.equal(report.ok, true);
  assert.deepEqual(report.userDataDirs, ['/tmp/profile']);
  assert.deepEqual(report.violations, []);
});

test('profile preflight rejects a helper that falls back to the host Wick profile', () => {
  const rows = parseProcessTable([
    '100 1 /tmp/Wick.app/Contents/MacOS/Wick',
    '101 100 /tmp/Wick.app/Contents/Frameworks/Wick Helper.app/Contents/MacOS/Wick Helper --type=gpu-process --user-data-dir=/Users/wangli/Library/Application Support/Wick',
  ].join('\n'));

  const report = checkProcessProfile({
    rows,
    rootPid: 100,
    appBundle: '/tmp/Wick.app',
    userData: '/tmp/profile',
    forbiddenProfiles: ['/Users/wangli/Library/Application Support/Wick'],
  });

  assert.equal(report.ok, false);
  assert.match(report.violations[0], /未使用隔离 profile|host profile/i);
});
