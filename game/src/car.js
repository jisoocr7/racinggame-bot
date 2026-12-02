// The car: arcade physics (throttle, brake, steering, grip, grass, walls,
// car-to-car bumps) and the top-down drawing of one car, silhouette included.

import { PHYSICS, TRACK_HALF_WIDTH, RUNOFF, KMH_PER_PXS, PALETTE } from './config.js';
import {
  TRACK_LENGTH, centerline, nearestSampleNear, pointAt, lateralOffset,
} from './track.js';
import { clamp, angleDelta } from './random.js';

// Skid-mark trail shared by all cars: {x, y, life} per rear wheel, fading.
export const skidMarks = [];
const MAX_SKIDS = 900;

export function clearSkids() {
  skidMarks.length = 0;
}

export class Car {
  constructor(def, slot) {
    this.def = def;
    this.slot = slot; // grid slot, 0 is pole
    this.x = 0;
    this.y = 0;
    this.heading = 0;
    this.vx = 0;
    this.vy = 0;
    this.steer = 0; // smoothed visual steering, -1..1
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = false;
    this.offTrack = false;
    this.scraping = false;
    this.skidding = false;
    this.sample = 0; // nearest centerline sample
    this.progress = 0; // distance along the loop, 0..TRACK_LENGTH
    this.lap = 1;
    this.checkpoints = 0; // quarter marks passed in order this lap
    this.finished = false;
    this.finishTime = null;
    this.lapStart = 0;
    this.lastLapMs = null;
    this.bestLapMs = null;
    this.distance = 0; // total distance raced, for ranking
    this.sparkTimer = 0;
    this.dustTimer = 0;
  }

  get speed() {
    return Math.hypot(this.vx, this.vy);
  }

  get kmh() {
    return Math.round(this.speed * KMH_PER_PXS);
  }

  get forwardSpeed() {
    return this.vx * Math.cos(this.heading) + this.vy * Math.sin(this.heading);
  }

  placeOnGrid() {
    // Grid slots: two columns behind the start line, pole on the inside.
    const row = Math.floor(this.slot / 2);
    const col = this.slot % 2;
    const behind = 46 + row * 58;
    const across = col === 0 ? -30 : 30;
    const p = pointAt(-behind);
    const nx = -Math.sin(p.heading);
    const ny = Math.cos(p.heading);
    this.x = p.x + nx * across;
    this.y = p.y + ny * across;
    this.heading = p.heading;
    this.vx = 0;
    this.vy = 0;
    const near = nearestSampleNear(this.x, this.y, 0);
    this.sample = near.index;
    this.progress = centerline.dist[this.sample];
    this.lap = 1;
    this.checkpoints = 0;
    this.finished = false;
    this.finishTime = null;
    this.distance = 0;
  }

  // Place the car at a distance along the loop (used by screenshot scenes).
  placeAt(along, across = 0) {
    const p = pointAt(along);
    const nx = -Math.sin(p.heading);
    const ny = Math.cos(p.heading);
    this.x = p.x + nx * across;
    this.y = p.y + ny * across;
    this.heading = p.heading;
    const v = this.def.topSpeed * 0.62;
    this.vx = Math.cos(p.heading) * v;
    this.vy = Math.sin(p.heading) * v;
    const near = nearestSampleNear(this.x, this.y, p.index);
    this.sample = near.index;
    this.progress = centerline.dist[this.sample];
  }

  step(dt, nowMs) {
    const P = PHYSICS;
    const def = this.def;
    const fx = Math.cos(this.heading);
    const fy = Math.sin(this.heading);
    let vF = this.vx * fx + this.vy * fy;
    let vL = -this.vx * fy + this.vy * fx;

    // Track state: how far off the asphalt are we?
    const near = nearestSampleNear(this.x, this.y, this.sample);
    this.sample = near.index;
    this.offTrack = near.dist > TRACK_HALF_WIDTH;
    const lat = lateralOffset(this.x, this.y, this.sample);

    // Steering: less lock at speed, and the car only turns while rolling.
    // A slow-rolling car keeps some lock so it can steer out of trouble.
    // Authority follows total speed, not forward speed: a car sliding
    // sideways against a wall still has its wheels turning. The reverse
    // flip has a deadband: near zero, a wall rebound must never flip the
    // steering — only a real reverse (vF < -30) inverts it.
    const steerTarget = clamp(this.steerInput ?? 0, -1, 1);
    const steerMax = P.steerMax / (1 + Math.abs(vF) * P.steerSpeedFalloff);
    let speedFactor = clamp(this.speed / 170, 0, 1);
    if (this.throttle > 0 || this.speed > 8) speedFactor = Math.max(speedFactor, 0.3);
    const reversing = vF < -30;
    const turn = steerTarget * steerMax * P.turnRate * speedFactor * (reversing ? -1 : 1);
    this.heading += turn * dt;
    this.steer += (steerTarget - this.steer) * Math.min(1, dt * 10);

    // Longitudinal: engine, brake, reverse, drag.
    const top = def.topSpeed * (this.offTrack ? 0.82 : 1);
    const accel = def.accel * (this.offTrack ? P.grassAccelFactor : 1);
    if (this.throttle > 0 && vF < top) vF += accel * this.throttle * dt;
    if (this.brake > 0) {
      if (vF > 20) vF -= P.brakeDecel * this.brake * dt;
      else vF -= P.reverseAccel * this.brake * dt; // stopped: brake becomes reverse
    }
    if (vF < -P.reverseTopSpeed) vF = -P.reverseTopSpeed;
    const dragK = P.drag * (this.offTrack ? P.grassDrag : 1);
    vF -= vF * Math.abs(vF) * dragK * dt;
    vF -= vF * P.rollingDrag * dt;

    // Lateral grip: the tyres eat sideways velocity, unless drifting.
    const grip = this.handbrake ? P.gripDrift : this.offTrack ? P.gripGrass : def.grip;
    vL *= Math.exp(-grip * dt);
    this.skidding = Math.abs(vL) > 130 || (this.handbrake && Math.abs(vF) > 220);

    // Recompose velocity from the new heading.
    const nfx = Math.cos(this.heading);
    const nfy = Math.sin(this.heading);
    this.vx = nfx * vF - nfy * vL;
    this.vy = nfy * vF + nfx * vL;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // Walls: the runoff ends in a tyre wall. Push the car back onto the
    // gravel, kill the outward velocity, keep some speed, spark and shake.
    this.scraping = false;
    const after = nearestSampleNear(this.x, this.y, this.sample);
    this.sample = after.index;
    const limit = TRACK_HALF_WIDTH + RUNOFF;
    if (after.dist > limit) {
      const p = centerline.samples[after.index];
      const h = centerline.heading[after.index];
      const nx = -Math.sin(h);
      const ny = Math.cos(h);
      const off = lateralOffset(this.x, this.y, after.index);
      const side = off >= 0 ? 1 : -1;
      this.x = p[0] + nx * side * limit;
      this.y = p[1] + ny * side * limit;
      // Remove the velocity component pointing into the wall, with a small
      // rebound, and only light scrape friction on the rest — so a car can
      // slide along the wall and steer free instead of getting pinned.
      const into = this.vx * nx * side + this.vy * ny * side;
      if (into > 0) {
        this.vx -= nx * side * into * 1.2;
        this.vy -= ny * side * into * 1.2;
        this.vx *= 0.99;
        this.vy *= 0.99;
      }
      this.scraping = true;
      this.sparkTimer = nowMs;
    }

    // Skid marks from the rear wheels while sliding.
    if (this.skidding) {
      const bx = this.x - nfx * 14;
      const by = this.y - nfy * 14;
      const px = -nfy;
      const py = nfx;
      for (const s of [-1, 1]) {
        skidMarks.push({ x: bx + px * 8 * s, y: by + py * 8 * s, life: 1 });
      }
      if (skidMarks.length > MAX_SKIDS) skidMarks.splice(0, skidMarks.length - MAX_SKIDS);
    }

    // Progress along the loop, for laps and ranking.
    const prevProgress = this.progress;
    this.progress = centerline.dist[this.sample];
    let dProgress = this.progress - prevProgress;
    if (dProgress < -TRACK_LENGTH / 2) dProgress += TRACK_LENGTH;
    if (dProgress > TRACK_LENGTH / 2) dProgress -= TRACK_LENGTH;
    this.distance += Math.max(0, dProgress);

    // Quarter checkpoints, in order, then the start line closes the lap.
    const quarter = Math.floor((this.progress / TRACK_LENGTH) * 4);
    if (quarter === this.checkpoints + 1 || (this.checkpoints === 3 && quarter === 0)) {
      // Crossing into the next quarter (or wrapping past the line with all 4).
      if (quarter === this.checkpoints + 1) this.checkpoints = quarter;
    }
    return { crossedLine: prevProgress > TRACK_LENGTH * 0.9 && this.progress < TRACK_LENGTH * 0.1 };
  }

  // Called by the race when this car crosses the line with all checkpoints.
  completeLap(nowMs) {
    const lapMs = nowMs - this.lapStart;
    this.lastLapMs = lapMs;
    if (this.bestLapMs === null || lapMs < this.bestLapMs) this.bestLapMs = lapMs;
    this.lap += 1;
    this.checkpoints = 0;
    this.lapStart = nowMs;
  }

  // Rank key: laps completed, then distance along the current lap.
  get rankScore() {
    return (this.lap - 1) * TRACK_LENGTH + this.progress;
  }

  // ---- drawing ------------------------------------------------------------

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.heading);
    // Shadow.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.roundRect(-19, -11 + 3, 40, 24, 7);
    ctx.fill();
    // Body: a long-nose silhouette with a tapered tail, per-car colour.
    const body = ctx.createLinearGradient(0, -12, 0, 12);
    body.addColorStop(0, this.def.color);
    body.addColorStop(0.5, this.def.color);
    body.addColorStop(1, this.def.dark);
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(21, -6);
    ctx.lineTo(16, -11);
    ctx.lineTo(-8, -12);
    ctx.lineTo(-19, -9);
    ctx.lineTo(-20, -5);
    ctx.lineTo(-20, 5);
    ctx.lineTo(-19, 9);
    ctx.lineTo(-8, 12);
    ctx.lineTo(16, 11);
    ctx.lineTo(21, 6);
    ctx.closePath();
    ctx.fill();
    // Roof + windshield, offset toward the nose.
    ctx.fillStyle = this.def.roof;
    ctx.beginPath();
    ctx.roundRect(-6, -8, 15, 16, 4);
    ctx.fill();
    ctx.fillStyle = 'rgba(20, 24, 34, 0.85)';
    ctx.beginPath();
    ctx.roundRect(6, -7.5, 5, 15, 2);
    ctx.fill();
    // Rear wing.
    ctx.fillStyle = this.def.dark;
    ctx.fillRect(-21, -11, 4, 22);
    // Headlights.
    ctx.fillStyle = '#fff6c9';
    ctx.fillRect(19.5, -8, 2.5, 4);
    ctx.fillRect(19.5, 4, 2.5, 4);
    // Wheels: front pair steers visibly.
    ctx.fillStyle = '#101012';
    const steerAngle = this.steer * 0.42;
    for (const [wx, wy, front] of [[12, -12, true], [12, 12, true], [-13, -12, false], [-13, 12, false]]) {
      ctx.save();
      ctx.translate(wx, wy);
      if (front) ctx.rotate(steerAngle);
      ctx.fillRect(-5, -2.5, 10, 5);
      ctx.restore();
    }
    ctx.restore();
  }
}

// ---- car-to-car collisions --------------------------------------------------

export function resolveCollisions(cars) {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = 34;
      if (d >= min || d === 0) continue;
      const nx = dx / d;
      const ny = dy / d;
      const overlap = (min - d) / 2;
      a.x -= nx * overlap;
      a.y -= ny * overlap;
      b.x += nx * overlap;
      b.y += ny * overlap;
      const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rel < 0) {
        const impulse = -rel * PHYSICS.collideRestitution;
        a.vx -= nx * impulse;
        a.vy -= ny * impulse;
        b.vx += nx * impulse;
        b.vy += ny * impulse;
      }
    }
  }
}

export function fadeSkids(dt) {
  for (let i = skidMarks.length - 1; i >= 0; i--) {
    skidMarks[i].life -= dt * 0.12;
    if (skidMarks[i].life <= 0) skidMarks.splice(i, 1);
  }
}

export function drawSkids(ctx) {
  if (!skidMarks.length) return;
  ctx.save();
  ctx.lineCap = 'round';
  for (const m of skidMarks) {
    ctx.strokeStyle = `rgba(20, 20, 22, ${0.5 * m.life})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(m.x, m.y);
    ctx.lineTo(m.x + 1, m.y + 1);
    ctx.stroke();
  }
  ctx.restore();
}
