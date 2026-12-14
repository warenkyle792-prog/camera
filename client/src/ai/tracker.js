/**
 * Multi-person tracker.
 *
 * Associates detections between frames using a combination of Intersection over
 * Union and centre-distance cost, so a person keeps a stable temporary ID while
 * they remain visible. IDs are never reused and expire after `maxAge` frames
 * without a match.
 */
import { bboxIou, bboxCenter, dist2d } from './math.js';

const MATCH_IOU = 0.18;
const MATCH_CENTER = 0.35; // normalised units, scaled by frame diagonal

export class MultiPersonTracker {
  /**
   * @param {{maxAge?:number, maxTracks?:number, matchCenter?:number}} [opts]
   *   `matchCenter` is the centre-distance gate in normalised units. Face
   *   boxes are small, so callers tracking faces pass a much smaller gate
   *   than the whole-body default of 0.35.
   */
  constructor({ maxAge = 30, maxTracks = 16, matchCenter = MATCH_CENTER } = {}) {
    this.maxAge = maxAge;
    this.maxTracks = maxTracks;
    this.matchCenter = matchCenter;
    this.tracks = new Map();
    this.nextId = 1;
  }

  /**
   * @param {Array<{bbox:{x:number,y:number,w:number,h:number}}>} detections
   * @param {{width:number,height:number}} frame
   * @returns {Map<index, trackId>} mapping from detection index to track id
   */
  update(detections, frame) {
    const now = performance.now();
    const diag = Math.hypot(frame.width || 1, frame.height || 1);
    const gate = (diag / Math.max(frame.width, frame.height)) * this.matchCenter;

    const active = [...this.tracks.values()].filter((t) => !t.lost);
    const unmatchedDetections = new Set(detections.map((_, i) => i));
    const unmatchedTracks = new Set(active.map((t) => t.id));
    const pairs = [];

    for (const t of active) {
      detections.forEach((d, i) => {
        const iou = bboxIou(t.bbox, d.bbox);
        const cd = dist2d(bboxCenter(t.bbox), bboxCenter(d.bbox)) / Math.max(1, diag);
        if (iou >= MATCH_IOU || cd <= gate) {
          // Higher is better.
          pairs.push({ track: t, index: i, score: iou * 2 - cd });
        }
      });
    }

    pairs.sort((a, b) => b.score - a.score);
    const mapping = new Map();

    for (const p of pairs) {
      if (!unmatchedTracks.has(p.track.id) || !unmatchedDetections.has(p.index)) continue;
      unmatchedTracks.delete(p.track.id);
      unmatchedDetections.delete(p.index);
      const det = detections[p.index];
      const prev = p.track.bbox;
      const prevCenter = bboxCenter(prev);
      const center = bboxCenter(det);
      const dt = Math.max(16, now - p.track.updatedAt) / 1000;

      p.track.bbox = det.bbox;
      p.track.velocity = {
        x: (center.x - prevCenter.x) / dt,
        y: (center.y - prevCenter.y) / dt,
      };
      p.track.scale = Math.sqrt(det.bbox.w * det.bbox.h) / Math.max(1e-6, Math.sqrt(prev.w * prev.h));
      p.track.hits += 1;
      p.track.misses = 0;
      p.track.updatedAt = now;
      p.track.age += 1;
      p.track.detectionIndex = p.index;
      mapping.set(p.index, p.track.id);
    }

    for (const i of unmatchedDetections) {
      if (this.tracks.size >= this.maxTracks) continue;
      const det = detections[i];
      const id = this.nextId++;
      this.tracks.set(id, {
        id,
        bbox: det.bbox,
        velocity: { x: 0, y: 0 },
        scale: 1,
        hits: 1,
        misses: 0,
        age: 1,
        updatedAt: now,
        createdAt: now,
        detectionIndex: i,
        lost: false,
      });
      mapping.set(i, id);
    }

    for (const id of unmatchedTracks) {
      const t = this.tracks.get(id);
      if (!t) continue;
      t.misses += 1;
      t.age += 1;
      t.detectionIndex = null;
      if (t.misses > this.maxAge) t.lost = true;
    }

    // Drop long-lost tracks so the map cannot grow unbounded.
    for (const [id, t] of this.tracks) {
      if (t.lost && now - t.updatedAt > 5000) this.tracks.delete(id);
    }

    return mapping;
  }

  get(id) {
    return this.tracks.get(id) ?? null;
  }

  active() {
    return [...this.tracks.values()].filter((t) => !t.lost);
  }

  reset() {
    this.tracks.clear();
    this.nextId = 1;
  }
}
