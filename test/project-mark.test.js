import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectMark, projectMarks } from '../web/project-mark.js';

test('英文多词名称取词首字母', () => {
  assert.equal(projectMark('CodeLead'), 'CL');
  assert.equal(projectMark('code lead'), 'CL');
  assert.equal(projectMark('my-side-project'), 'MS');
});

test('英文单词名称取首字母加第二个小写字母', () => {
  assert.equal(projectMark('looma'), 'Lo');
  assert.equal(projectMark('x'), 'X');
});

test('中文名称取前两个字', () => {
  assert.equal(projectMark('项目栏视觉整理'), '项目');
  assert.equal(projectMark('账单'), '账单');
});

test('空名称与非字母名称回退占位符', () => {
  assert.equal(projectMark(''), '?');
  assert.equal(projectMark('   '), '?');
  assert.equal(projectMark('---'), '?');
});

test('重名与近名项目自动区分且互不重复', () => {
  const marks = projectMarks(['CodeLead', 'code lead', 'looma', 'loom', '项目栏视觉整理', '项目管理系统', '项目管理系统']);
  assert.equal(marks[0], 'CL');
  assert.equal(marks[4], '项目');
  assert.equal(new Set(marks.map(m => m.toLowerCase())).size, marks.length);
});

test('重名扩展最多到三个字，之后追加序号', () => {
  assert.deepEqual(projectMarks(['looma', 'looma', 'looma']), ['Lo', 'Loo', 'Lo2']);
  assert.deepEqual(projectMarks(['项目栏视觉整理', '项目管理系统', '项目管理系统']), ['项目', '项目管', '项目2']);
});
