// The track: a closed Catmull-Rom loop, sampled into a centerline, plus the
// queries the cars and the race logic need (nearest sample, curvature, lap
// checkpoints) and the code that paints it.

import {
  TRACK_POINTS, TRACK_SAMPLES, TRACK_HALF_WIDTH, RUNOFF, PALETTE,
} from './config.js';
import { clamp, mulberry32 } from './random.js';

// ---- centerline -----------------------------------------------------------

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

function buildCenterline() {
  const pts = TRACK_POINTS;
  const n = pts.length;
  const per = TRACK_SAMPLES / n;
  const samples = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const count = Math.round(per);
    for (let k = 0; k < count; k++) {
      samples.push(catmullRom(p0, p1, p2, p3, k / count));
    }
  }
  // Cumulative distance and heading per sample.
  const dist = new Float64Array(samples.length + 1);
  const heading = new Float64Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % samples.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    dist[i + 1] = dist[i] + Math.hypot(dx, dy);
    heading[i] = Math.atan2(dy, dx);
  }
  return { samples, dist, heading, length: dist[samples.length] };
}

export const centerline = buildCenterline();
export const TRACK_LENGTH = centerline.length;
export const SAMPLE_COUNT = centerline.samples.length;

// Curvature at a sample, from the heading change over a small window.
const CURVATURE_SPAN = 14;
export function curvatureAt(i) {
  const n = SAMPLE_COUNT;
  const a = centerline.heading[(i - CURVATURE_SPAN + n) % n];
  const b = centerline.heading[(i + CURVATURE_SPAN) % n];
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  const arc = centerline.dist[Math.min(i + CURVATURE_SPAN, n)] - centerline.dist[Math.max(i - CURVATURE_SPAN, 0)];
  return Math.abs(d) / Math.max(arc, 1);
}

// ---- nearest-sample queries ----------------------------------------------

// Full scan, used once to seed a car's progress and as a fallback.
export function nearestSample(x, y) {
  let best = 0;
  let bestD = Infinity;
  const s = centerline.samples;
  for (let i = 0; i < s.length; i++) {
    const dx = s[i][0] - x;
    const dy = s[i][1] - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  return { index: best, dist: Math.sqrt(bestD) };
}

// Cheap local search around the last known sample; the car cannot teleport.
export function nearestSampleNear(x, y, last) {
  const n = SAMPLE_COUNT;
  const s = centerline.samples;
  let best = last;
  let bestD = Infinity;
  for (let k = -48; k <= 48; k++) {
    const i = (last + k + n) % n;
    const dx = s[i][0] - x;
    const dy = s[i][1] - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  // If the local window lost the car (a respawn, a big jump), rescan fully.
  if (bestD > (TRACK_HALF_WIDTH + RUNOFF + 120) ** 2) return nearestSample(x, y);
  return { index: best, dist: Math.sqrt(bestD) };
}

// A point on the centerline at a distance `along` (px) from the start line,
// plus the heading there. `along` wraps around the loop.
export function pointAt(along) {
  const total = TRACK_LENGTH;
  let d = ((along % total) + total) % total;
  const dist = centerline.dist;
  let lo = 0;
  let hi = SAMPLE_COUNT;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dist[mid] < d) lo = mid + 1;
    else hi = mid;
  }
  const i = Math.max(0, lo - 1);
  const segLen = dist[i + 1] - dist[i];
  const t = segLen > 0 ? (d - dist[i]) / segLen : 0;
  const a = centerline.samples[i];
  const b = centerline.samples[(i + 1) % SAMPLE_COUNT];
  return {
    x: a[0] + (b[0] - a[0]) * t,
    y: a[1] + (b[1] - a[1]) * t,
    heading: centerline.heading[i],
    index: i,
  };
}

// Signed lateral offset from the centerline at a sample: + means left of the
// direction of travel.
export function lateralOffset(x, y, index) {
  const p = centerline.samples[index];
  const h = centerline.heading[index];
  const dx = x - p[0];
  const dy = y - p[1];
  return -Math.sin(h) * dx + Math.cos(h) * dy;
}

// ---- decorations ----------------------------------------------------------

// Deterministic scatter: rocks, tufts and tyre stacks placed once from a seed,
// kept clear of the asphalt. Computed lazily so the module stays cheap.
let decorations = null;
export function getDecorations() {
  if (decorations) return decorations;
  const rng = mulberry32(20261202);
  const items = [];
  for (let i = 0; i < 260; i++) {
    const x = 60 + rng() * 2480;
    const y = 60 + rng() * 1580;
    const near = nearestSample(x, y);
    if (near.dist < TRACK_HALF_WIDTH + 90) continue;
    const r = rng();
    items.push({
      x, y,
      kind: r < 0.45 ? 'tuft' : r < 0.8 ? 'rock' : 'tyres',
      size: 5 + rng() * 14,
      rot: rng() * Math.PI * 2,
      shade: 0.85 + rng() * 0.3,
    });
  }
  decorations = items;
  return items;
}

// ---- painting -------------------------------------------------------------

function traceCenterline(ctx) {
  const s = centerline.samples;
  ctx.beginPath();
  ctx.moveTo(s[0][0], s[0][1]);
  for (let i = 1; i < s.length; i++) ctx.lineTo(s[i][0], s[i][1]);
  ctx.closePath();
}

export function drawGround(ctx, view) {
  // Desert bowl: warm ground with soft radial shading, then a darker infield
  // ring so the asphalt reads against it.
  const g = ctx.createRadialGradient(1300, 850, 200, 1300, 850, 1500);
  g.addColorStop(0, PALETTE.groundLight);
  g.addColorStop(0.6, PALETTE.ground);
  g.addColorStop(1, PALETTE.groundDark);
  ctx.fillStyle = g;
  ctx.fillRect(view.x, view.y, view.w, view.h);
  // Faint contour rings, like a topo map of the ridge.
  ctx.strokeStyle = 'rgba(120, 80, 30, 0.10)';
  ctx.lineWidth = 2;
  for (let r = 0; r < 4; r++) {
    ctx.beginPath();
    ctx.ellipse(1300, 850, 420 + r * 260, 260 + r * 190, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

export function drawTrack(ctx) {
  const hw = TRACK_HALF_WIDTH;
  // Gravel runoff.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  traceCenterline(ctx);
  ctx.strokeStyle = '#a87c46';
  ctx.lineWidth = (hw + RUNOFF) * 2;
  ctx.stroke();
  // Red/white curbs on the outer edge.
  traceCenterline(ctx);
  ctx.strokeStyle = PALETTE.curbRed;
  ctx.lineWidth = hw * 2 + 14;
  ctx.setLineDash([46, 46]);
  ctx.stroke();
  ctx.setLineDash([]);
  traceCenterline(ctx);
  ctx.strokeStyle = PALETTE.curbWhite;
  ctx.lineWidth = hw * 2 + 14;
  ctx.setLineDash([46, 46]);
  ctx.lineDashOffset = 46;
  ctx.stroke();
  ctx.setLineDash([]);
  // Asphalt.
  traceCenterline(ctx);
  ctx.strokeStyle = PALETTE.asphalt;
  ctx.lineWidth = hw * 2;
  ctx.stroke();
  // Centre dashes.
  traceCenterline(ctx);
  ctx.strokeStyle = 'rgba(245, 242, 232, 0.28)';
  ctx.lineWidth = 4;
  ctx.setLineDash([26, 34]);
  ctx.stroke();
  ctx.setLineDash([]);
  // Edge lines.
  traceCenterline(ctx);
  ctx.strokeStyle = 'rgba(245, 242, 232, 0.55)';
  ctx.lineWidth = 3;
  ctx.stroke();
  drawStartLine(ctx);
}

function drawStartLine(ctx) {
  // Chequered start/finish band across the asphalt at sample 0.
  const p = centerline.samples[0];
  const h = centerline.heading[0];
  const hw = TRACK_HALF_WIDTH;
  const nx = -Math.sin(h);
  const ny = Math.cos(h);
  const fx = Math.cos(h);
  const fy = Math.sin(h);
  const cols = 8;
  const rows = 2;
  const cellW = (hw * 2) / cols;
  const cellH = 11;
  ctx.save();
  ctx.translate(p[0], p[1]);
  ctx.rotate(h);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? PALETTE.startWhite : PALETTE.startBlack;
      ctx.fillRect(-hw + c * cellW, -cellH + r * cellH, cellW + 0.5, cellH + 0.5);
    }
  }
  ctx.restore();
  // "START" painted just past the line, readable from the grid.
  ctx.save();
  ctx.translate(p[0] + fx * 70, p[1] + fy * 70);
  ctx.rotate(h);
  ctx.fillStyle = 'rgba(245, 242, 232, 0.85)';
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('START', 0, 0);
  ctx.restore();
  void nx; void ny;
}

export function drawDecorations(ctx, view) {
  const items = getDecorations();
  for (const it of items) {
    if (it.x < view.x - 40 || it.x > view.x + view.w + 40) continue;
    if (it.y < view.y - 40 || it.y > view.y + view.h + 40) continue;
    ctx.save();
    ctx.translate(it.x, it.y);
    ctx.rotate(it.rot);
    if (it.kind === 'tuft') {
      ctx.strokeStyle = `rgba(122, 96, 44, ${0.55 * it.shade})`;
      ctx.lineWidth = 2;
      for (let k = -2; k <= 2; k++) {
        ctx.beginPath();
        ctx.moveTo(k * 3, 0);
        ctx.lineTo(k * 4, -it.size);
        ctx.stroke();
      }
    } else if (it.kind === 'rock') {
      ctx.fillStyle = `rgb(${Math.round(150 * it.shade)}, ${Math.round(118 * it.shade)}, ${Math.round(84 * it.shade)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, it.size, it.size * 0.7, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Tyre stack: three dark rings.
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = k === 2 ? '#26262a' : '#1a1a1c';
        ctx.beginPath();
        ctx.arc(-it.size * 0.4 + k * it.size * 0.4, 0, it.size * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#3d3d42';
        ctx.beginPath();
        ctx.arc(-it.size * 0.4 + k * it.size * 0.4, 0, it.size * 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

// Minimap: the loop shrunk into a box, cars as dots.
export function drawMinimap(ctx, x, y, w, h, cars, playerId) {
  const s = centerline.samples;
  const pad = 8;
  const sx = (w - pad * 2) / 2600;
  const sy = (h - pad * 2) / 1700;
  const scale = Math.min(sx, sy);
  const ox = x + (w - 2600 * scale) / 2;
  const oy = y + (h - 1700 * scale) / 2;
  ctx.save();
  ctx.fillStyle = 'rgba(12, 10, 14, 0.72)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.fill();
  ctx.beginPath();
  for (let i = 0; i < s.length; i++) {
    const px = ox + s[i][0] * scale;
    const py = oy + s[i][1] * scale;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.strokeStyle = '#f5efe4';
  ctx.lineWidth = 3;
  ctx.stroke();
  for (const car of cars) {
    ctx.fillStyle = car.def.color;
    ctx.beginPath();
    ctx.arc(ox + car.x * scale, oy + car.y * scale, car.def.isPlayer ? 5 : 3.5, 0, Math.PI * 2);
    ctx.fill();
    if (car.def.isPlayer) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  ctx.restore();
  void clamp;
}
