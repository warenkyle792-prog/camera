/**
 * Canvas overlays for the Live Vision screen.
 * Coordinates are normalised 0..1 and scaled to the canvas here.
 */

/** MediaPipe Pose (33 landmarks) connection graph. */
const POSE_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8], [9, 10],
  [11, 12], [11, 13], [13, 15], [15, 17], [15, 19], [15, 21], [17, 19],
  [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [27, 29], [29, 31], [27, 31],
  [24, 26], [26, 28], [28, 30], [30, 32], [28, 32],
];

/** MediaPipe Hands (21 landmarks) connection graph. */
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const BLUE = '#38bdf8';
const BLUE_DIM = 'rgba(56,189,248,0.35)';
const GREEN = '#34d399';
const AMBER = '#fbbf24';
const RED = '#f87171';
const WHITE = 'rgba(255,255,255,0.92)';

function chip(ctx, x, y, lines, accent) {
  const padX = 10;
  const lineH = 15;
  const w = Math.max(...lines.map((l) => ctx.measureText(l.text).width)) + padX * 2;
  const h = lines.length * lineH + 12;
  const left = Math.max(4, Math.min(x - w / 2, ctx.canvas.width - w - 4));
  const top = Math.max(4, y - h);

  ctx.save();
  ctx.fillStyle = 'rgba(8,11,18,0.82)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1;
  roundRect(ctx, left, top, w, h, 7);
  ctx.fill();
  ctx.stroke();

  // accent bar
  ctx.fillStyle = accent;
  ctx.fillRect(left, top + 6, 3, h - 12);

  ctx.textBaseline = 'top';
  lines.forEach((line, i) => {
    ctx.font = line.bold ? '600 12px Inter, sans-serif' : '400 11px Inter, sans-serif';
    ctx.fillStyle = line.color || WHITE;
    ctx.fillText(line.text, left + padX, top + 8 + i * lineH);
  });
  ctx.restore();
  return { left, top, w, h };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function withGlow(ctx, color, blur, fn) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.strokeStyle = color;
  fn();
  ctx.restore();
}

export function drawOverlay(ctx, state, { width, height }) {
  ctx.clearRect(0, 0, width, height);
  if (!state) return;

  const px = (v) => v * width;
  const py = (v) => v * height;

  // --- people -------------------------------------------------------------
  for (const person of state.people ?? []) {
    const status = person.identity?.status;
    const notVerified = status === 'unknown' || status === 'rejected';
    const accent = status === 'verified' ? GREEN : notVerified ? AMBER : BLUE;

    // Unrecognised people get an explicit dashed frame so they are pointed
    // out on the feed even when the label chip is clipped or overlapping.
    if (notVerified) {
      ctx.save();
      ctx.strokeStyle = AMBER;
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.globalAlpha = 0.9;
      roundRect(
        ctx,
        px(person.bbox.x),
        py(person.bbox.y),
        px(person.bbox.w),
        py(person.bbox.h),
        8
      );
      ctx.stroke();
      ctx.restore();

      // Labelled below the frame — the identity chip already sits above the
      // head, so this keeps the two from colliding.
      ctx.save();
      ctx.font = '700 10px Inter, sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillStyle = AMBER;
      ctx.fillText('NOT RECOGNISED', px(person.bbox.x), py(person.bbox.y + person.bbox.h) + 6);
      ctx.restore();
    }

    // skeleton
    const lm = person.landmarks;
    if (lm && lm.length >= 33) {
      withGlow(ctx, BLUE, 8, () => {
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        for (const [a, b] of POSE_CONNECTIONS) {
          const pa = lm[a];
          const pb = lm[b];
          if (!pa || !pb) continue;
          if ((pa.visibility ?? 1) < 0.3 || (pb.visibility ?? 1) < 0.3) continue;
          ctx.beginPath();
          ctx.moveTo(px(pa.x), py(pa.y));
          ctx.lineTo(px(pb.x), py(pb.y));
          ctx.stroke();
        }
      });
      ctx.fillStyle = WHITE;
      for (const p of lm) {
        if ((p.visibility ?? 1) < 0.35) continue;
        ctx.beginPath();
        ctx.arc(px(p.x), py(p.y), 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // hand skeleton
    for (const hand of person.hands ?? []) {
      if (!hand?.landmarks) continue;
      ctx.save();
      ctx.strokeStyle = 'rgba(167,139,250,0.95)';
      ctx.lineWidth = 2;
      ctx.shadowColor = 'rgba(167,139,250,0.7)';
      ctx.shadowBlur = 6;
      for (const [a, b] of HAND_CONNECTIONS) {
        const pa = hand.landmarks[a];
        const pb = hand.landmarks[b];
        if (!pa || !pb) continue;
        ctx.beginPath();
        ctx.moveTo(px(pa.x), py(pa.y));
        ctx.lineTo(px(pb.x), py(pb.y));
        ctx.stroke();
      }
      ctx.fillStyle = '#c4b5fd';
      for (const p of hand.landmarks) {
        ctx.beginPath();
        ctx.arc(px(p.x), py(p.y), 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // identity card anchored above the head
    const head = person.headAnchor ?? { x: person.bbox.x + person.bbox.w / 2, y: person.bbox.y };
    const anchorX = px(head.x);
    const anchorY = py(head.y) - 14;

    const lines = [];
    if (person.identity?.status === 'verified' && person.identity.employee) {
      lines.push({ text: 'EMPLOYEE RECOGNISED', bold: true, color: GREEN });
      lines.push({ text: person.identity.employee.full_name.toUpperCase(), bold: true });
      lines.push({ text: `Employee ID: ${person.identity.employee.employee_number}` });
      lines.push({ text: `Department: ${person.identity.employee.department}` });
      lines.push({ text: 'Status: VERIFIED', color: GREEN });
    } else if (notVerified) {
      lines.push({ text: 'UNKNOWN PERSON', bold: true, color: AMBER });
      lines.push({ text: 'Identity: NOT VERIFIED', color: AMBER });
    } else {
      lines.push({ text: `PERSON ${String(person.id).padStart(2, '0')}`, bold: true, color: BLUE });
      lines.push({ text: 'Identity: analysing…', color: 'rgba(255,255,255,0.6)' });
    }
    lines.push({ text: `${person.activity ?? '—'}  ·  ${person.movement ?? '—'}` });
    if (person.gesture && person.gesture !== 'None') {
      lines.push({ text: `Gesture: ${person.gesture}`, color: '#c4b5fd' });
    }
    chip(ctx, anchorX, anchorY, lines, accent);

    // face reticle
    if (person.faceBox) {
      const fb = person.faceBox;
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.6;
      const x = px(fb.x);
      const y = py(fb.y);
      const w = px(fb.w);
      const h = py(fb.h);
      const c = Math.min(w, h) * 0.28;
      // corner brackets
      ctx.beginPath();
      ctx.moveTo(x, y + c);
      ctx.lineTo(x, y);
      ctx.lineTo(x + c, y);
      ctx.moveTo(x + w - c, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + c);
      ctx.moveTo(x + w, y + h - c);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x + w - c, y + h);
      ctx.moveTo(x + c, y + h);
      ctx.lineTo(x, y + h);
      ctx.lineTo(x, y + h - c);
      ctx.stroke();
      ctx.restore();
    }
  }

  // --- predictions --------------------------------------------------------
  const prediction = (state.people ?? []).find((p) => p.prediction);
  if (prediction) {
    const text = `${prediction.prediction.label}  ·  ${(prediction.prediction.confidence * 100).toFixed(0)}%`;
    ctx.save();
    ctx.font = '600 13px Inter, sans-serif';
    const w = ctx.measureText(text).width + 34;
    const x = (width - w) / 2;
    const y = 18;
    ctx.fillStyle = 'rgba(8,11,18,0.9)';
    ctx.strokeStyle = BLUE;
    ctx.lineWidth = 1;
    roundRect(ctx, x, y, w, 30, 15);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = BLUE;
    ctx.beginPath();
    ctx.arc(x + 15, y + 15, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = WHITE;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 27, y + 15.5);
    ctx.restore();
  }
}

export function drawVideoFrame(ctx, video, { width, height }) {
  ctx.clearRect(0, 0, width, height);
  if (video && video.readyState >= 2) {
    ctx.drawImage(video, 0, 0, width, height);
  }
}

export const overlayColors = { BLUE, BLUE_DIM, GREEN, AMBER, RED, WHITE };
