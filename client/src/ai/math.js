/** Shared geometry helpers for the RADA vision pipeline. */

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const dist2d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export const lerp = (a, b, t) => a + (b - a) * t;

/** Angle at `b` in degrees for the triangle a-b-c. */
export function angleAt(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y };
  const v2 = { x: c.x - b.x, y: c.y - b.y };
  const dot = v1.x * v2.x + v1.y * v2.y;
  const m1 = Math.hypot(v1.x, v1.y);
  const m2 = Math.hypot(v2.x, v2.y);
  if (m1 === 0 || m2 === 0) return 180;
  const cos = clamp(dot / (m1 * m2), -1, 1);
  return (Math.acos(cos) * 180) / Math.PI;
}

/** Angle of the vector a->b relative to the downward +y axis, in degrees. */
export function torsoAngle(upper, lower) {
  const dx = lower.x - upper.x;
  const dy = lower.y - upper.y;
  if (Math.hypot(dx, dy) === 0) return 0;
  // 0deg = perfectly upright (upper directly above lower)
  return (Math.atan2(Math.abs(dx), Math.abs(dy)) * 180) / Math.PI;
}

export function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function bboxOf(points, pad = 0) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  return {
    x: minX - w * pad,
    y: minY - h * pad,
    w: w * (1 + pad * 2),
    h: h * (1 + pad * 2),
  };
}

export function bboxCenter(b) {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

export function bboxIou(a, b) {
  const ax2 = a.x + a.w;
  const ay2 = a.y + a.h;
  const bx2 = b.x + b.w;
  const by2 = b.y + b.h;
  const ix1 = Math.max(a.x, b.x);
  const iy1 = Math.max(a.y, b.y);
  const ix2 = Math.min(ax2, bx2);
  const iy2 = Math.min(ay2, by2);
  const iw = ix2 - ix1;
  const ih = iy2 - iy1;
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  return inter / (a.w * a.h + b.w * b.h - inter);
}

/** Fixed-capacity ring buffer of frame samples. */
export class RingBuffer {
  constructor(capacity) {
    this.capacity = capacity;
    this.items = [];
  }

  push(item) {
    this.items.push(item);
    if (this.items.length > this.capacity) this.items.shift();
    return this.items;
  }

  get all() {
    return this.items;
  }

  get length() {
    return this.items.length;
  }

  get last() {
    return this.items[this.items.length - 1] ?? null;
  }

  clear() {
    this.items = [];
  }
}

/** Simple exponential moving average. */
export class Ema {
  constructor(alpha = 0.3, initial = 0) {
    this.alpha = alpha;
    this.value = initial;
    this.seeded = false;
  }

  update(v) {
    if (!this.seeded) {
      this.value = v;
      this.seeded = true;
      return v;
    }
    this.value = this.alpha * v + (1 - this.alpha) * this.value;
    return this.value;
  }

  reset(v = 0) {
    this.value = v;
    this.seeded = false;
  }
}

/** Linear regression slope over evenly spaced samples (per-sample delta). */
export function slope(values) {
  const n = values.length;
  if (n < 3) return 0;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    num += (i - meanX) * (values[i] - meanY);
    den += (i - meanX) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

export const ACTIVITIES = [
  'Standing',
  'Sitting',
  'Walking',
  'Running',
  'Bending',
  'Leaning',
  'Turning',
  'Raising a hand',
  'Waving',
  'Crouching',
  'Stationary',
];

export const MOVEMENTS = [
  'Stationary',
  'Approaching camera',
  'Moving away from camera',
  'Moving across frame',
  'Entering view',
  'Leaving camera view',
];

export const GESTURES = [
  'Open palm',
  'Closed fist',
  'Thumbs up',
  'Thumbs down',
  'Peace sign',
  'Pointing',
  'Waving',
  'Raised hand',
  'None',
];
