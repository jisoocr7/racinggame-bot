// The race: states (title, countdown, racing, finished), lap counting,
// positions, timing and results. The cars themselves live in car.js; this
// file decides what a lap means and who is winning.

import { CARS, RACE_LAPS, COUNTDOWN_MS } from './config.js';
import { TRACK_LENGTH } from './track.js';
import { Car, clearSkids, resolveCollisions } from './car.js';
import { makeAiState, driveAi } from './ai.js';
import { mulberry32 } from './random.js';

export const STATES = {
  TITLE: 'title',
  COUNTDOWN: 'countdown',
  RACING: 'racing',
  FINISHED: 'finished',
};

export function formatTime(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '--:--.---';
  const total = Math.max(0, Math.floor(ms));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const milli = total % 1000;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(milli).padStart(3, '0')}`;
}

export class Race {
  constructor(seed = 20261202) {
    this.seed = seed;
    this.rng = mulberry32(seed);
    this.cars = CARS.map((def, i) => new Car(def, i));
    this.aiStates = new Map();
    for (const car of this.cars) {
      this.aiStates.set(car, makeAiState(car, this.rng));
    }
    this.state = STATES.TITLE;
    this.autopilot = false; // when true the player's car drives itself
    this.camShift = { x: 0, y: 0 }; // camera target offset, for shot framing
    this.timeBase = 0; // subtracted from performance.now(): re-based after a fast-forward
    this._simNow = 0;
    this.raceStartMs = 0;
    this.raceTimeMs = 0;
    this.countdownStartMs = 0;
    this.countdownStep = -1; // last light lit, for beeps
    this.positions = [...this.cars];
    this.winner = null;
    this.onCountdownStep = null; // (step: 0..2 lights, 3 = GO) => void
    this.onFinish = null; // (car) => void
    this.onLap = null; // (car) => void
    this.reset();
  }

  reset() {
    clearSkids();
    this.rng = mulberry32(this.seed);
    this.aiStates = new Map();
    for (const car of this.cars) {
      this.aiStates.set(car, makeAiState(car, this.rng));
      car.placeOnGrid();
      car.lapStart = 0;
    }
    this.state = STATES.TITLE;
    this.raceStartMs = 0;
    this.raceTimeMs = 0;
    this.countdownStartMs = 0;
    this.countdownStep = -1;
    this.winner = null;
    this.updatePositions();
  }

  get player() {
    return this.cars[0];
  }

  // The race clock: real time minus the base a screenshot fast-forward set.
  clockMs(realNowMs) {
    return realNowMs - this.timeBase;
  }

  startCountdown(nowMs) {
    this.reset();
    this.camShift = { x: 0, y: 0 };
    this.state = STATES.COUNTDOWN;
    this.countdownStartMs = nowMs;
    this.countdownStep = -1;
  }

  // One fixed step. `input` supplies the player's controls; `nowMs` is the
  // race clock in milliseconds.
  step(dt, nowMs, input) {
    if (this.state === STATES.COUNTDOWN) {
      const elapsed = nowMs - this.countdownStartMs;
      const step = Math.floor(elapsed / 1000);
      if (step !== this.countdownStep) {
        this.countdownStep = step;
        if (this.onCountdownStep) this.onCountdownStep(Math.min(step, 3));
      }
      if (elapsed >= COUNTDOWN_MS) {
        this.state = STATES.RACING;
        this.raceStartMs = nowMs;
        for (const car of this.cars) car.lapStart = nowMs;
        if (this.onCountdownStep) this.onCountdownStep(3); // GO
      }
      return;
    }
    if (this.state !== STATES.RACING && this.state !== STATES.FINISHED) return;

    // The clock keeps running after the player finishes so cars still out
    // there record real finish times for the results table.
    this.raceTimeMs = nowMs - this.raceStartMs;
    const nowSec = nowMs / 1000;
    const player = this.player;

    for (const car of this.cars) {
      if (car.finished) {
        // A finished car coasts on, AI-driven, out of the way.
        const st = this.aiStates.get(car);
        driveAi(st, dt, nowSec, player.rankScore);
        continue;
      }
      if (car === player && !this.autopilot) {
        car.steerInput = input.steer;
        car.throttle = input.throttle;
        car.brake = input.brake;
        car.handbrake = input.handbrake;
      } else {
        const st = this.aiStates.get(car);
        driveAi(st, dt, nowSec, player.rankScore);
      }
    }

    for (const car of this.cars) {
      const res = car.step(dt, nowMs);
      // Laps count in RACING and, for cars still out there, after the
      // player has finished — so the results table gets real times. A car
      // that already finished never laps again.
      if (res.crossedLine && !car.finished && (this.state === STATES.RACING || this.state === STATES.FINISHED)) {
        if (car.checkpoints >= 3) {
          car.completeLap(nowMs);
          if (this.onLap) this.onLap(car);
          if (car.lap > RACE_LAPS && !car.finished) {
            car.finished = true;
            car.finishTime = this.raceTimeMs;
            if (car === player) {
              this.state = STATES.FINISHED;
              this.winner = this.positions[0];
              if (this.onFinish) this.onFinish(car);
            }
          }
        }
      }
    }
    resolveCollisions(this.cars);
    this.updatePositions();
  }

  updatePositions() {
    this.positions = [...this.cars].sort((a, b) => b.rankScore - a.rankScore);
  }

  positionOf(car) {
    return this.positions.indexOf(car) + 1;
  }

  // Gap from this car to the car ahead, in seconds at current pace.
  gapToLeader(car) {
    const leader = this.positions[0];
    if (car === leader) return 0;
    const distGap = leader.rankScore - car.rankScore;
    const pace = Math.max(240, car.speed);
    return distGap / pace;
  }

  // Results table for the finish screen, best first. Gaps are measured
  // against the first car across the line, not necessarily the player.
  results() {
    const finished = this.positions.filter((c) => c.finished);
    const leaderTime = finished.length
      ? Math.min(...finished.map((c) => c.finishTime))
      : this.raceTimeMs;
    return this.positions.map((car) => {
      let gap;
      if (car.finished) {
        gap = (car.finishTime - leaderTime) / 1000;
      } else {
        // Still out there: estimate from the distance left to cover.
        const remaining = (RACE_LAPS - (car.lap - 1)) * TRACK_LENGTH - car.progress;
        gap = Math.max(0, remaining / Math.max(240, car.speed));
      }
      return {
        car,
        pos: this.positionOf(car),
        gap,
        finished: car.finished,
        bestLapMs: car.bestLapMs,
      };
    });
  }
}
