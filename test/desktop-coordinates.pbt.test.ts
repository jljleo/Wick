import assert from 'node:assert/strict';
import { collect, gen, property, type Gen } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';
import {
  appKitRectToQuartz,
  clampPointToRect,
  mapImagePointToQuartz,
  type CaptureCoordinateFrame,
  type Rect,
} from '../src/desktop/coordinates.ts';

const frameGen: Gen<CaptureCoordinateFrame> = gen.record({
  imageWidth: gen.int({ min: 1, max: 7680 }),
  imageHeight: gen.int({ min: 1, max: 4320 }),
  logicalBounds: gen.record({
    x: gen.int({ min: -3840, max: 3840 }),
    y: gen.int({ min: -2160, max: 2160 }),
    width: gen.int({ min: 1, max: 3840 }),
    height: gen.int({ min: 1, max: 2160 }),
  }),
  scaleFactor: gen.constantFrom(1, 1.5, 2, 3),
});

const rectGen: Gen<Rect> = gen.record({
  x: gen.int({ min: -3840, max: 3840 }),
  y: gen.int({ min: -2160, max: 2160 }),
  width: gen.int({ min: 0, max: 3840 }),
  height: gen.int({ min: 0, max: 2160 }),
});

const EPS = 1e-9;

propTest(
  'mapImagePointToQuartz stays within logicalBounds and preserves corners and monotonicity',
  property(
    frameGen,
    gen.int({ min: -2000, max: 9000 }),
    gen.int({ min: -2000, max: 6000 }),
    gen.int({ min: -2000, max: 9000 }),
    (frame, x1, y1, x2) => {
      const { logicalBounds: b } = frame;
      const inBounds = x1 >= 0 && x1 <= frame.imageWidth && y1 >= 0 && y1 <= frame.imageHeight;
      collect(inBounds ? 'inside-image' : 'clamped-outside-image');
      collect(b.x < 0 || b.y < 0 ? 'secondary-negative-display' : 'primary-positive-display');

      const mapped = mapImagePointToQuartz(frame, x1, y1);
      assert.ok(mapped.x >= b.x - EPS && mapped.x <= b.x + b.width + EPS, `x out of bounds: ${mapped.x}`);
      assert.ok(mapped.y >= b.y - EPS && mapped.y <= b.y + b.height + EPS, `y out of bounds: ${mapped.y}`);

      const topLeft = mapImagePointToQuartz(frame, 0, 0);
      assert.ok(Math.abs(topLeft.x - b.x) <= EPS && Math.abs(topLeft.y - b.y) <= EPS);

      const bottomRight = mapImagePointToQuartz(frame, frame.imageWidth, frame.imageHeight);
      assert.ok(Math.abs(bottomRight.x - (b.x + b.width)) <= EPS);
      assert.ok(Math.abs(bottomRight.y - (b.y + b.height)) <= EPS);

      const mapped2 = mapImagePointToQuartz(frame, x2, y1);
      if (x1 <= x2) assert.ok(mapped.x <= mapped2.x + EPS);
      else assert.ok(mapped.x >= mapped2.x - EPS);
    },
  )
    .cover('inside-image', 5)
    .cover('clamped-outside-image', 30)
    .cover('secondary-negative-display', 40),
);

propTest(
  'appKitRectToQuartz is an exact involution preserving x, width, and height',
  property(
    rectGen,
    gen.int({ min: 1, max: 4320 }),
    (rect, primaryHeight) => {
      const quartz = appKitRectToQuartz(rect, primaryHeight);
      assert.equal(quartz.x, rect.x);
      assert.equal(quartz.width, rect.width);
      assert.equal(quartz.height, rect.height);

      const roundTrip = appKitRectToQuartz(quartz, primaryHeight);
      assert.deepEqual(roundTrip, rect);
    },
  ),
);

propTest(
  'clampPointToRect is idempotent and keeps interior points unchanged',
  property(
    gen.record({ x: gen.int({ min: -5000, max: 5000 }), y: gen.int({ min: -5000, max: 5000 }) }),
    rectGen,
    (point, rect) => {
      const clamped = clampPointToRect(point, rect);
      assert.ok(clamped.x >= rect.x && clamped.x <= rect.x + rect.width);
      assert.ok(clamped.y >= rect.y && clamped.y <= rect.y + rect.height);
      assert.deepEqual(clampPointToRect(clamped, rect), clamped);

      const wasInside =
        point.x >= rect.x && point.x <= rect.x + rect.width
        && point.y >= rect.y && point.y <= rect.y + rect.height;
      if (wasInside) assert.deepEqual(clamped, point);
    },
  ),
);
