// Screenshot scenes: deterministic setups behind ?shot= so the entry's
// screenshots are real renders of the game, not staged images. Each scene
// fast-forwards the same simulation the player drives — autopilot on —
// then lets the live loop take over for the shot.

import { STATES } from './race.js';

const DT = 1 / 60;

// Drive the race forward `seconds` of game time without rendering.
function fastForward(race, seconds, input) {
  let nowMs = race._simNow ?? 0;
  const end = nowMs + seconds * 1000;
  while (nowMs < end) {
    race.step(DT, nowMs, input);
    nowMs += DT * 1000;
    if (race.state === STATES.FINISHED && race.player.finished) break;
  }
  race._simNow = nowMs;
  return nowMs;
}

function jumpToRacing(race) {
  // Skip the countdown: the scene opens mid-race with the clock running.
  race.reset();
  race.state = STATES.RACING;
  race.raceStartMs = 0;
  race._simNow = 0;
  for (const car of race.cars) car.lapStart = 0;
  race.autopilot = true;
}

export function setupShot(race, shot, input) {
  if (shot === 'start') {
    // Title screen: the grid, the start line, the whole field waiting.
    // Shift the camera so the cars sit in the open upper half, above the
    // bottom-sheet title card.
    race.reset();
    race.state = STATES.TITLE;
    race.camShift = { x: 0, y: 320 };
    return 'title';
  }
  if (shot === 'play') {
    // Mid-race, lap 2, the player dicing in the pack on the top esses.
    jumpToRacing(race);
    fastForward(race, 20, input);
    return 'racing';
  }
  if (shot === 'end') {
    // The chequered flag: fast-forward the whole race, player included,
    // until the player crosses the line for the final time.
    jumpToRacing(race);
    let nowMs = 0;
    while (!race.player.finished && nowMs < 240000) {
      nowMs = fastForward(race, 5, input);
    }
    return 'finished';
  }
  return null;
}

// After a fast-forward the live loop's clock (performance.now) is far ahead
// of the simulated clock. Rebase it so race times keep reading true.
export function rebaseClock(race) {
  const simNow = race._simNow ?? 0;
  race.timeBase = performance.now() - simNow;
}
