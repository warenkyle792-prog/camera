/**
 * Canvas overlays for the Live Camera screen.
 *
 * Coordinates are normalised 0..1 and scaled to the canvas here. The overlay
 * draws exactly two things: the frame around each tracked face, and the
 * identity chip that says who that face matched. No skeletons, no gesture
 * labels, no activity labels, no predictions.
 */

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
  ctx.fillStyle = 'rgba(8,11,18,0.86)';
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

/** Corner-bracket reticle around a face box. */
function reticle(ctx, x, y, w, h, color) {
  const c = Math.min(w, h) * 0.28;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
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

export function drawOverlay(ctx, state, { width, height }) {
  ctx.clearRect(0, 0, width, height);
  if (!state) return;

  const px = (v) => v * width;
  const py = (v) => v * height;

  for (const person of state.people ?? []) {
    const status = person.identity?.status;
    const notVerified = status === 'unknown' || status === 'rejected';
    const accent = status === 'verified' ? GREEN : notVerified ? AMBER : BLUE;

    const box = person.faceBox ?? person.bbox;
    if (!box) continue;
    const x = px(box.x);
    const y = py(box.y);
    const w = px(box.w);
    const h = px(box.h);

    // Unrecognised people get an explicit dashed frame so they are pointed
    // out on the feed even when the label chip is clipped or overlapping.
    if (notVerified) {
      ctx.save();
      ctx.strokeStyle = AMBER;
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.globalAlpha = 0.9;
      roundRect(ctx, x, y, w, h, 8);
      ctx.stroke();
      ctx.restore();
    } else {
      reticle(ctx, x, y, w, h, accent);
    }

    if (notVerified) {
      ctx.save();
      ctx.font = '700 10px Inter, sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillStyle = AMBER;
      ctx.fillText('NOT RECOGNISED', x, y + h + 6);
      ctx.restore();
    }

    // identity card anchored above the head
    const head = person.headAnchor ?? { x: box.x + box.w / 2, y: box.y };
    const anchorX = px(head.x);
    const anchorY = py(head.y) - 14;

    const lines = [];
    if (person.identity?.status === 'verified' && person.identity.employee) {
      const emp = person.identity.employee;
      lines.push({ text: 'EMPLOYEE RECOGNISED', bold: true, color: GREEN });
      lines.push({ text: emp.full_name.toUpperCase(), bold: true });
      lines.push({ text: `Employee ID: ${emp.employee_number}` });
      if (emp.department) lines.push({ text: `Department: ${emp.department}` });
      lines.push({ text: 'Status: VERIFIED', color: GREEN });
    } else if (notVerified) {
      lines.push({ text: 'UNKNOWN PERSON', bold: true, color: AMBER });
      lines.push({ text: 'Employee not registered.', color: AMBER });
    } else {
      lines.push({ text: `PERSON ${String(person.id).padStart(2, '0')}`, bold: true, color: BLUE });
      lines.push({ text: 'Identity: analysing…', color: 'rgba(255,255,255,0.6)' });
    }
    chip(ctx, anchorX, anchorY, lines, accent);
  }
}

export function drawVideoFrame(ctx, video, { width, height }) {
  ctx.clearRect(0, 0, width, height);
  if (video && video.readyState >= 2) {
    ctx.drawImage(video, 0, 0, width, height);
  }
}

export const overlayColors = { BLUE, BLUE_DIM, GREEN, AMBER, RED, WHITE };
