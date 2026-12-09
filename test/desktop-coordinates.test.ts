import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appKitRectToQuartz,
  clampPointToRect,
  mapImagePointToQuartz,
} from '../src/desktop/coordinates.ts';
import type { CaptureCoordinateFrame } from '../src/desktop/coordinates.ts';

const retinaFrame: CaptureCoordinateFrame = {
  imageWidth: 3024,
  imageHeight: 1964,
  logicalBounds: { x: 0, y: 0, width: 1512, height: 982 },
  scaleFactor: 2,
};

test('1x 与 Retina 2x 抓屏像素都能换算回全局逻辑点', () => {
  const oneX: CaptureCoordinateFrame = {
    imageWidth: 1512,
    imageHeight: 982,
    logicalBounds: { x: 0, y: 0, width: 1512, height: 982 },
    scaleFactor: 1,
  };
  assert.deepEqual(mapImagePointToQuartz(oneX, 800, 400), { x: 800, y: 400 });
  assert.deepEqual(mapImagePointToQuartz(retinaFrame, 1600, 800), { x: 800, y: 400 });
  assert.deepEqual(mapImagePointToQuartz(retinaFrame, 0, 0), { x: 0, y: 0 });
  assert.deepEqual(mapImagePointToQuartz(retinaFrame, 3024, 1964), { x: 1512, y: 982 });
});

test('长边缩放到 1920 的抓屏图按缩放比例还原到逻辑点', () => {
  // 3456×2234 抓屏缩放到 1920×1241，对应逻辑窗口 1728×1117。
  const frame: CaptureCoordinateFrame = {
    imageWidth: 1920,
    imageHeight: 1241,
    logicalBounds: { x: 100, y: 200, width: 1728, height: 1117 },
    scaleFactor: 2,
  };
  assert.deepEqual(mapImagePointToQuartz(frame, 0, 0), { x: 100, y: 200 });
  assert.deepEqual(mapImagePointToQuartz(frame, 960, 620.5), { x: 964, y: 758.5 });
  assert.deepEqual(mapImagePointToQuartz(frame, 1920, 1241), { x: 1828, y: 1317 });
});

test('左侧与上方外接屏的负坐标偏移保持不变', () => {
  const leftDisplay: CaptureCoordinateFrame = {
    imageWidth: 2560,
    imageHeight: 1440,
    logicalBounds: { x: -2560, y: -200, width: 2560, height: 1440 },
    scaleFactor: 1,
  };
  assert.deepEqual(mapImagePointToQuartz(leftDisplay, 0, 0), { x: -2560, y: -200 });
  assert.deepEqual(mapImagePointToQuartz(leftDisplay, 1280, 720), { x: -1280, y: 520 });
});

test('越界抓屏像素被钳制到图像边缘而不是回绕', () => {
  assert.deepEqual(mapImagePointToQuartz(retinaFrame, -50, -10), { x: 0, y: 0 });
  assert.deepEqual(mapImagePointToQuartz(retinaFrame, 9999, 9999), { x: 1512, y: 982 });
});

test('非法抓屏帧与非有限坐标显式抛错，避免误点其它位置', () => {
  assert.throws(
    () => mapImagePointToQuartz({ ...retinaFrame, logicalBounds: { ...retinaFrame.logicalBounds, width: 0 } }, 10, 10),
    /logical bounds must be positive/,
  );
  assert.throws(() => mapImagePointToQuartz({ ...retinaFrame, imageWidth: 0 }, 10, 10), /image size must be positive/);
  assert.throws(() => mapImagePointToQuartz({ ...retinaFrame, scaleFactor: 0 }, 10, 10), /scale factor must be positive/);
  assert.throws(() => mapImagePointToQuartz(retinaFrame, Number.NaN, 10), /non-finite/);
});

test('AppKit 左下角原点矩形转换到 Quartz 左上角原点，含菜单栏与负 y', () => {
  assert.deepEqual(
    appKitRectToQuartz({ x: 0, y: 0, width: 1512, height: 982 }, 1080),
    { x: 0, y: 98, width: 1512, height: 982 },
  );
  assert.deepEqual(
    appKitRectToQuartz({ x: -1200, y: -300, width: 400, height: 200 }, 1080),
    { x: -1200, y: 1180, width: 400, height: 200 },
  );
  assert.throws(() => appKitRectToQuartz({ x: 0, y: 0, width: 1, height: 1 }, Number.POSITIVE_INFINITY), /non-finite/);
});

test('点击坐标钳制到给定矩形内，保留合法点', () => {
  assert.deepEqual(clampPointToRect({ x: 10, y: 20 }, { x: 0, y: 0, width: 100, height: 50 }), { x: 10, y: 20 });
  assert.deepEqual(clampPointToRect({ x: -10, y: 90 }, { x: 0, y: 0, width: 100, height: 50 }), { x: 0, y: 50 });
  assert.throws(() => clampPointToRect({ x: Number.NaN, y: 0 }, { x: 0, y: 0, width: 1, height: 1 }), /non-finite/);
});
