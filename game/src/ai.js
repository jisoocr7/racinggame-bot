// The AI driver: chase a point ahead on the racing line, brake for corners
// by reading the curvature ahead, and stay near the player with a gentle
// rubber band so the field stays close for a whole race.

import { PHYSICS } from './config.js';
import { TRACK_LENGTH, SAMPLE_COUNT, curvatureAt, pointAt } from './track.js';
import { clamp, angleDelta } from './random.js';

// Steering-limited corner speed: at speed v the car can turn at most
// omega = turnRate * steerMax / (1 + v*falloff) rad/s, so its turning radius
// is v/omega. A corner of curvature c needs radius <= 1/c, which solves to
// f*v^2 + v - w/c <= 0 with w = turnRate*steerMax*gripFactor. The result is
// the fastest the car can carry through the corner — brake early to hit it.
export function cornerSpeedFor(curvature, gripFactor = 1) {
  if (curvature <= 1e-6) return Infinity;
  const f = PHYSICS.steerSpeedFalloff;
  const w = PHYSICS.turnRate * PHYSICS.steerMax * gripFactor;
  return (-1 + Math.sqrt(1 + 4 * f * (w / curvature))) / (2 * f);
}

// Each AI car holds its own line offset and a little wobble so the field
// does not drive in a train.
export function makeAiState(car, rng) {
  return {
    car,
    lineOffset: (rng() - 0.5) * 56,
    wobblePhase: rng() * Math.PI * 2,
    wobbleSpeed: 0.5 + rng() * 0.7,
    aggression: 0.9 + rng() * 0.2,
  };
}

export function driveAi(state, dt, nowSec, playerProgress) {
  const car = state.car;
  const def = car.def;
  const speed = Math.abs(car.forwardSpeed);

  // Rubber band: the field closes up. An AI far ahead of the player loses a
  // little top speed; one far behind gains a little. Capped, subtle.
  const gap = playerProgress - car.rankScore; // + means the player is ahead
  const band = clamp(gap / 1400, -0.09, 0.09);

  // Look ahead: further when fast. Aim at the racing line with this car's
  // offset, plus a slow wobble.
  const lookahead = 90 + speed * 0.42;
  const target = pointAt(car.progress + lookahead);
  const wobble = Math.sin(nowSec * state.wobbleSpeed + state.wobblePhase) * 8;
  const nx = -Math.sin(target.heading);
  const ny = Math.cos(target.heading);
  const tx = target.x + nx * (state.lineOffset + wobble);
  const ty = target.y + ny * (state.lineOffset + wobble);
  const desiredHeading = Math.atan2(ty - car.y, tx - car.x);
  const headingError = angleDelta(car.heading, desiredHeading);
  car.steerInput = clamp(headingError * 2.4, -1, 1);

  // Corner speed: read the worst curvature in the braking zone ahead and
  // cap speed so the car can actually turn through it. Brake early, carry
  // speed through — the same limit the player's steering lives under.
  let worstCurve = 0;
  const scan = 26;
  for (let k = 0; k < scan; k++) {
    const idx = (target.index + k * 4) % SAMPLE_COUNT;
    const c = curvatureAt(idx);
    if (c > worstCurve) worstCurve = c;
  }
  const cornerSpeed = cornerSpeedFor(worstCurve, def.grip / 7.5) * 0.95;
  const targetSpeed = Math.min(
    def.topSpeed * def.skill * state.aggression * (1 + band),
    cornerSpeed,
  );

  if (speed < targetSpeed - 12) {
    car.throttle = 1;
    car.brake = 0;
  } else if (speed > targetSpeed + 25) {
    car.throttle = 0;
    car.brake = 1;
  } else {
    car.throttle = 0.25;
    car.brake = 0;
  }
  car.handbrake = false;
}
