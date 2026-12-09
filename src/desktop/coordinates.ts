export type Rect = { x: number; y: number; width: number; height: number };

export type CaptureCoordinateFrame = {
  imageWidth: number;
  imageHeight: number;
  /** Logical display/window rect in Quartz top-left global coordinate space (points). */
  logicalBounds: Rect;
  scaleFactor: number;
};

function assertFrame(frame: CaptureCoordinateFrame): void {
  const values = [
    frame.imageWidth,
    frame.imageHeight,
    frame.logicalBounds.x,
    frame.logicalBounds.y,
    frame.logicalBounds.width,
    frame.logicalBounds.height,
    frame.scaleFactor,
  ];
  if (values.some(value => !Number.isFinite(value))) {
    throw new RangeError('capture frame contains a non-finite value');
  }
  if (frame.imageWidth <= 0 || frame.imageHeight <= 0) {
    throw new RangeError('capture frame image size must be positive');
  }
  if (frame.logicalBounds.width <= 0 || frame.logicalBounds.height <= 0) {
    throw new RangeError('capture frame logical bounds must be positive');
  }
  if (frame.scaleFactor <= 0) {
    throw new RangeError('capture frame scale factor must be positive');
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Maps a pixel in the (possibly downscaled) capture image to Quartz global points,
 * clamping out-of-image coordinates to the nearest edge instead of wrapping them.
 */
export function mapImagePointToQuartz(
  frame: CaptureCoordinateFrame,
  imageX: number,
  imageY: number,
): { x: number; y: number } {
  assertFrame(frame);
  if (!Number.isFinite(imageX) || !Number.isFinite(imageY)) {
    throw new RangeError('image point contains a non-finite value');
  }
  const pixelsPerPointX = frame.imageWidth / frame.logicalBounds.width;
  const pixelsPerPointY = frame.imageHeight / frame.logicalBounds.height;
  return {
    x: frame.logicalBounds.x + clamp(imageX, 0, frame.imageWidth) / pixelsPerPointX,
    y: frame.logicalBounds.y + clamp(imageY, 0, frame.imageHeight) / pixelsPerPointY,
  };
}

/** AppKit (bottom-left origin) → Quartz (top-left origin) for a rect on the primary display. */
export function appKitRectToQuartz(rect: Rect, primaryScreenHeight: number): Rect {
  if (![rect.x, rect.y, rect.width, rect.height, primaryScreenHeight].every(Number.isFinite)) {
    throw new RangeError('rect contains a non-finite value');
  }
  return {
    x: rect.x,
    y: primaryScreenHeight - (rect.y + rect.height),
    width: rect.width,
    height: rect.height,
  };
}

export function clampPointToRect(
  point: { x: number; y: number },
  rect: Rect,
): { x: number; y: number } {
  if (![point.x, point.y, rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) {
    throw new RangeError('point or rect contains a non-finite value');
  }
  if (rect.width < 0 || rect.height < 0) {
    throw new RangeError('rect size must be non-negative');
  }
  return {
    x: clamp(point.x, rect.x, rect.x + rect.width),
    y: clamp(point.y, rect.y, rect.y + rect.height),
  };
}
