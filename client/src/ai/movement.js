/**
 * Movement analysis: direction, velocity and scale trend for one tracked person.
 *
 * "Approaching / moving away" is derived from the change in the person's
 * bounding-box area over time (perspective), cross-checked against their
 * vertical motion and centre drift. Nothing here is guessed from one frame.
 */
import { RingBuffer, slope, clamp, bboxCenter } from './math.js';

export class MovementAnalyzer {
  constructor(windowFrames = 24) {
    this.areas = new RingBuffer(windowFrames);
    this.centers = new RingBuffer(windowFrames);
    this.times = new RingBuffer(windowFrames);
    this.speedEma = 0;
    this.seeded = false;
  }

  /**
   * @param {{bbox:{x:number,y:number,w:number,h:number}, t:number, speed:number}} obs
   */
  push(obs) {
    const area = obs.bbox.w * obs.bbox.h;
    const c = bboxCenter(obs.bbox);
    this.areas.push(area);
    this.centers.push(c);
    this.times.push(obs.t);

    this.speedEma = this.seeded ? 0.25 * obs.speed + 0.75 * this.speedEma : obs.speed;
    this.seeded = true;

    const n = this.areas.length;
    if (n < 6) {
      return { movement: 'Stationary', confidence: 0.3, velocity: this.speedEma, scaleRate: 0, detail: 'collecting frames' };
    }

    const areas = this.areas.all;
    const base = areas[0] || 1;
    const relSlope = slope(areas.map((a) => a / base)); // relative growth per frame
    const relPerSecond = relSlope * (n / Math.max(0.2, (this.times.last - this.times.all[0]) / 1000 || 1));

    const centers = this.centers.all;
    const dx = centers[centers.length - 1].x - centers[0].x;
    const dy = centers[centers.length - 1].y - centers[0].y;
    const drift = Math.hypot(dx, dy);

    const edge = this.edgeProximity(centers[centers.length - 1]);

    if (edge.leaving) {
      return {
        movement: 'Leaving camera view',
        confidence: clamp(0.6 + edge.score * 0.4, 0.6, 0.97),
        velocity: this.speedEma,
        scaleRate: relPerSecond,
        detail: edge.reason,
      };
    }

    if (relPerSecond > 0.28 && this.speedEma > 0.12) {
      return {
        movement: 'Approaching camera',
        confidence: clamp(0.55 + relPerSecond, 0.55, 0.96),
        velocity: this.speedEma,
        scaleRate: relPerSecond,
        detail: `box area growing ${(relPerSecond * 100).toFixed(0)}%/s`,
      };
    }
    if (relPerSecond < -0.28 && this.speedEma > 0.1) {
      return {
        movement: 'Moving away from camera',
        confidence: clamp(0.55 + Math.abs(relPerSecond), 0.55, 0.96),
        velocity: this.speedEma,
        scaleRate: relPerSecond,
        detail: `box area shrinking ${Math.abs(relPerSecond * 100).toFixed(0)}%/s`,
      };
    }
    if (this.speedEma > 0.3 || drift > 0.18) {
      const horizontal = Math.abs(dx) > Math.abs(dy) * 1.2;
      return {
        movement: horizontal ? 'Moving across frame' : this.speedEma > 0.3 ? 'Moving across frame' : 'Stationary',
        confidence: clamp(0.55 + this.speedEma / 4, 0.55, 0.92),
        velocity: this.speedEma,
        scaleRate: relPerSecond,
        detail: `centre drift ${(drift * 100).toFixed(0)}%`,
      };
    }
    if (edge.entering) {
      return { movement: 'Entering view', confidence: 0.65, velocity: this.speedEma, scaleRate: relPerSecond, detail: edge.reason };
    }

    return {
      movement: 'Stationary',
      confidence: clamp(0.6 + (0.15 - this.speedEma), 0.55, 0.94),
      velocity: this.speedEma,
      scaleRate: relPerSecond,
      detail: 'little displacement or scale change',
    };
  }

  edgeProximity(center) {
    const m = 0.06;
    const atLeft = center.x < m;
    const atRight = center.x > 1 - m;
    const atBottom = center.y > 1 - m;
    const atTop = center.y < m;
    const leaving = (atLeft || atRight || atBottom) && this.speedEma > 0.25;
    const entering = atTop && this.speedEma > 0.2;
    return {
      leaving,
      entering,
      score: leaving ? Math.max(m - Math.min(center.x, 1 - center.x), atBottom ? center.y - (1 - m) : 0) / m : 0,
      reason: leaving
        ? atBottom
          ? 'crossing the bottom edge of frame'
          : atLeft
            ? 'crossing the left edge of frame'
            : 'crossing the right edge of frame'
        : 'entering from the top edge',
    };
  }

  reset() {
    this.areas.clear();
    this.centers.clear();
    this.times.clear();
    this.speedEma = 0;
    this.seeded = false;
  }
}
