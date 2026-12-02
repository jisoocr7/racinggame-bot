// Rendering: the follow camera, the world (ground, track, skid marks, cars,
// dust and sparks), speed lines, and the DOM HUD that stays off the road.

import { VIEW, RACE_LAPS } from './config.js';
import {
  drawGround, drawTrack, drawDecorations, drawMinimap,
} from './track.js';
import { drawSkids, fadeSkids } from './car.js';
import { formatTime, STATES } from './race.js';
import { clamp, lerp } from './random.js';

// Particles: dust puffs on grass, sparks on the wall. {x, y, vx, vy, life, max, kind}
const particles = [];

export function spawnDust(x, y, n = 1) {
  for (let i = 0; i < n; i++) {
    particles.push({
      x: x + (Math.random() - 0.5) * 14,
      y: y + (Math.random() - 0.5) * 14,
      vx: (Math.random() - 0.5) * 60,
      vy: (Math.random() - 0.5) * 60 - 20,
      life: 0.7, max: 0.7, kind: 'dust',
    });
  }
  if (particles.length > 240) particles.splice(0, particles.length - 240);
}

export function spawnSparks(x, y, n = 6) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 120 + Math.random() * 260;
    particles.push({
      x, y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      life: 0.35, max: 0.35, kind: 'spark',
    });
  }
  if (particles.length > 240) particles.splice(0, particles.length - 240);
}

function stepParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= Math.exp(-2.4 * dt);
    p.vy *= Math.exp(-2.4 * dt);
  }
}

export class Camera {
  constructor() {
    this.x = 1300;
    this.y = 850;
    this.zoom = 0.85;
    this.shake = 0;
  }

  follow(targetX, targetY, dt) {
    const k = 1 - Math.exp(-4.5 * dt);
    this.x = lerp(this.x, targetX, k);
    this.y = lerp(this.y, targetY, k);
    this.shake = Math.max(0, this.shake - dt * 26);
  }

  // World rectangle currently on screen, for culling.
  viewRect() {
    const w = VIEW.width / this.zoom;
    const h = VIEW.height / this.zoom;
    return { x: this.x - w / 2, y: this.y - h / 2, w, h };
  }
}

export function renderWorld(ctx, race, camera, dt, nowMs) {
  const player = race.player;
  camera.follow(player.x + race.camShift.x, player.y + race.camShift.y, dt);
  if (player.scraping) camera.shake = Math.min(9, camera.shake + 5);

  // Spawn effects from the cars' state before drawing.
  for (const car of race.cars) {
    if (car.offTrack && car.speed > 140 && Math.random() < 0.5) {
      spawnDust(car.x, car.y, 1);
    }
    if (car.scraping && nowMs - car.sparkTimer < 120) {
      spawnSparks(car.x, car.y, 2);
    }
  }
  stepParticles(dt);
  fadeSkids(dt);

  const view = camera.viewRect();
  const shX = (Math.random() - 0.5) * camera.shake;
  const shY = (Math.random() - 0.5) * camera.shake;

  ctx.save();
  ctx.clearRect(0, 0, VIEW.width, VIEW.height);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-view.x + shX, -view.y + shY);

  drawGround(ctx, view);
  drawDecorations(ctx, view);
  drawTrack(ctx);
  drawSkids(ctx);
  drawParticles(ctx);
  // Cars furthest back first, so overlaps read correctly.
  const ordered = [...race.cars].sort((a, b) => a.y - b.y);
  for (const car of ordered) car.draw(ctx);
  ctx.restore();

  drawSpeedLines(ctx, player);
  drawMinimap(ctx, VIEW.width - 216, 64, 200, 132, race.cars, player.def.id);
}

function drawParticles(ctx) {
  for (const p of particles) {
    const t = p.life / p.max;
    if (p.kind === 'dust') {
      ctx.fillStyle = `rgba(217, 176, 120, ${0.5 * t})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4 + (1 - t) * 12, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = `rgba(255, 215, 106, ${t})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.2 * t + 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// Radial streaks at the screen edge when the player is flat out.
function drawSpeedLines(ctx, player) {
  const norm = clamp(player.speed / 660, 0, 1);
  if (norm < 0.55) return;
  const strength = (norm - 0.55) / 0.45;
  const cx = VIEW.width / 2;
  const cy = VIEW.height / 2;
  ctx.save();
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.35 * strength})`;
  ctx.lineWidth = 2;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.31;
    const r0 = 330 + (i % 3) * 26;
    const r1 = r0 + 26 + strength * 42;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.restore();
}

// ---- HUD (DOM, kept off the road at the top and bottom edges) -------------

export function updateHud(els, race, nowMs) {
  const player = race.player;
  const pos = race.positionOf(player);
  els.lap.textContent = `LAP ${Math.min(player.lap, RACE_LAPS)}/${RACE_LAPS}`;
  els.pos.textContent = `P${pos}/4`;
  els.pos.style.color = pos === 1 ? '#ffb02e' : '#f5efe4';
  els.time.textContent = formatTime(race.raceTimeMs);
  els.best.textContent = formatTime(player.bestLapMs);
  els.last.textContent = formatTime(player.lastLapMs);
  els.speed.textContent = String(player.kmh);
  const norm = clamp(player.speed / 660, 0, 1);
  els.speedBar.style.width = `${Math.round(norm * 100)}%`;
  els.speedBar.style.background = norm > 0.85 ? '#ff5a3c' : '#ffb02e';
  els.offTrack.style.opacity = player.offTrack && race.state === STATES.RACING ? '1' : '0';
  els.raceName.textContent = 'EMBER RIDGE GRAND PRIX';
}
