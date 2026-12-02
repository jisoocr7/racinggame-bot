// Ember Ridge Grand Prix — bootstrap and game loop. Wires the race, the
// input, the sound and the HUD together, runs the fixed-step simulation,
// and owns the title / countdown / results overlays.

import { VIEW } from './config.js';
import { Race, STATES, formatTime } from './race.js';
import { Input, bindButton } from './input.js';
import { SoundBank } from './audio.js';
import { Camera, renderWorld, updateHud } from './render.js';
import { setupShot, rebaseClock } from './shots.js';
import { hashSeed } from './random.js';

const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
const seed = seedParam ? hashSeed(seedParam) : 20261202;
const shot = params.get('shot');
const autopilotParam = params.get('autopilot') === '1';

const canvas = document.getElementById('game');
canvas.width = VIEW.width;
canvas.height = VIEW.height;
const ctx = canvas.getContext('2d');

const $ = (id) => document.getElementById(id);
const els = {
  hud: $('hud'),
  lap: $('hud-lap'),
  pos: $('hud-pos'),
  time: $('hud-time'),
  best: $('hud-best'),
  last: $('hud-last'),
  speed: $('hud-speed'),
  speedBar: $('hud-speedbar'),
  offTrack: $('hud-offtrack'),
  raceName: $('hud-racename'),
};

const race = new Race(seed);
const input = new Input();
input.attach();
const sound = new SoundBank();
const camera = new Camera();

let paused = false;
let goFlashUntil = 0;

// ---- overlays -------------------------------------------------------------

function show(el, on) {
  el.classList.toggle('hidden', !on);
}

function syncOverlays() {
  show($('title'), race.state === STATES.TITLE);
  show($('results'), race.state === STATES.FINISHED);
  show($('paused'), paused);
  show($('lights'), race.state === STATES.COUNTDOWN);
  show($('hud'), race.state !== STATES.TITLE);
  show($('speedo'), race.state !== STATES.TITLE);
}

function fillResults() {
  const rows = race.results();
  const playerPos = race.positionOf(race.player);
  const headline = $('results-headline');
  headline.textContent = playerPos === 1
    ? '🏁 YOU WIN THE EMBER RIDGE GRAND PRIX!'
    : `🏁 FINISHED P${playerPos} — ${race.player.def.name} takes ${['', '1st', '2nd', '3rd', '4th'][playerPos]} place`;
  const body = $('results-body');
  body.innerHTML = '';
  for (const r of rows) {
    const tr = document.createElement('tr');
    if (r.car === race.player) tr.className = 'me';
    const gapText = r.pos === 1 ? 'WINNER' : `+${r.gap.toFixed(3)}s`;
    tr.innerHTML = `<td>P${r.pos}</td><td><span class="swatch" style="background:${r.car.def.color}"></span>${r.car.def.name} · ${r.car.def.driver}</td><td>${gapText}</td><td>${formatTime(r.bestLapMs)}</td>`;
    body.appendChild(tr);
  }
  $('results-time').textContent = `Your time: ${formatTime(race.player.finishTime)} · Best lap: ${formatTime(race.player.bestLapMs)}`;
}

// ---- race events ----------------------------------------------------------

race.onCountdownStep = (step) => {
  const dots = document.querySelectorAll('#lights .light');
  dots.forEach((d, i) => {
    d.classList.toggle('on', i < step && step < 3);
    d.classList.toggle('go', step === 3);
  });
  $('lights-go').textContent = step === 3 ? 'GO!' : '';
  if (step < 3) sound.countdownBeep(false);
  else {
    sound.countdownBeep(true);
    goFlashUntil = performance.now() + 700;
  }
  syncOverlays();
};

race.onLap = (car) => {
  if (car === race.player) sound.beep(660, 0.1, 'triangle', 0.2);
};

race.onFinish = (car) => {
  sound.fanfare();
  sound.engineOff();
  fillResults();
  syncOverlays();
};

// ---- starting / restarting -------------------------------------------------

function startRace() {
  sound.ensure();
  paused = false;
  race.autopilot = autopilotParam || race.autopilot;
  race.startCountdown(race.clockMs(performance.now()));
  syncOverlays();
}

bindButton($('btn-start'), startRace);
bindButton($('btn-again'), startRace);
bindButton($('btn-restart'), () => { if (race.state !== STATES.TITLE) startRace(); });
bindButton($('btn-pause'), togglePause);
bindButton($('btn-mute'), () => {
  sound.ensure();
  sound.setMuted(!sound.muted);
  $('btn-mute').textContent = sound.muted ? '🔇 Muted' : '🔊 Sound';
});

function togglePause() {
  if (race.state !== STATES.RACING && race.state !== STATES.FINISHED) return;
  paused = !paused;
  if (paused) sound.engineOff();
  syncOverlays();
}

// ---- screenshot scenes -----------------------------------------------------

let shotMode = null;
if (shot) {
  shotMode = setupShot(race, shot, input);
  rebaseClock(race);
  if (shotMode === 'finished') fillResults();
  syncOverlays();
} else if (autopilotParam) {
  race.autopilot = true;
  startRace();
}
syncOverlays();

// ---- main loop -------------------------------------------------------------

const STEP = 1 / 60;
let last = performance.now();
let acc = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;

  // Keys that act on menus as well as the car.
  if (input.pressed('enter') || input.pressed(' ')) {
    if (race.state === STATES.TITLE) startRace();
    else if (race.state === STATES.FINISHED) startRace();
  }
  if (input.pressed('p') || input.pressed('escape')) togglePause();
  if (input.pressed('r') && race.state !== STATES.TITLE) startRace();
  if (input.pressed('m')) {
    sound.ensure();
    sound.setMuted(!sound.muted);
    $('btn-mute').textContent = sound.muted ? '🔇 Muted' : '🔊 Sound';
  }
  if (input.pressed('arrowup') || input.pressed('w')) sound.ensure();

  input.poll();

  if (!paused) {
    acc += realDt;
    let steps = 0;
    while (acc >= STEP && steps < 5) {
      const nowMs = race.clockMs(performance.now());
      race.step(STEP, nowMs, input);
      acc -= STEP;
      steps++;
    }
    if (steps === 5) acc = 0; // drop time rather than spiral after a hitch
  }

  // Engine sound follows the player's speed and throttle.
  if (race.state === STATES.RACING && !paused) {
    const player = race.player;
    sound.engine(Math.min(1, player.speed / 660), player.throttle);
    if (player.scraping) sound.scrape();
    else sound.scrapeOff();
  } else if (race.state !== STATES.RACING) {
    sound.engineOff();
    sound.scrapeOff();
  }

  renderWorld(ctx, race, camera, realDt, race.clockMs(now));
  updateHud(els, race, now);

  // Countdown "GO!" flash.
  if (goFlashUntil && now > goFlashUntil) {
    goFlashUntil = 0;
    $('lights-go').textContent = '';
  }

  // Live status line for screen readers.
  const status = $('status');
  if (race.state === STATES.RACING) {
    status.textContent = `Lap ${race.player.lap} of 3, position ${race.positionOf(race.player)} of 4, ${race.player.kmh} kilometres per hour.`;
  }
  input.endFrame();
}

function fitCanvas() {
  const scale = Math.min(window.innerWidth / VIEW.width, window.innerHeight / VIEW.height);
  canvas.style.width = `${Math.floor(VIEW.width * scale)}px`;
  canvas.style.height = `${Math.floor(VIEW.height * scale)}px`;
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

requestAnimationFrame(frame);

// ---- test hooks (not part of the game UI) ----------------------------------
// The play-test script drives these: state snapshots and a fast-forward.
window.__game = {
  race,
  input,
  camera,
  state() {
    const p = race.player;
    return {
      state: race.state,
      lap: p.lap,
      position: race.positionOf(p),
      kmh: p.kmh,
      heading: Math.round((p.heading * 180) / Math.PI),
      offTrack: p.offTrack,
      x: Math.round(p.x),
      y: Math.round(p.y),
      speed: Math.round(p.speed),
      raceTimeMs: Math.round(race.raceTimeMs),
      finished: p.finished,
      finishTime: p.finishTime,
      bestLapMs: p.bestLapMs,
      checkpoints: p.checkpoints,
      cars: race.cars.map((c) => ({
        name: c.def.name, lap: c.lap, finished: c.finished,
        progress: Math.round(c.progress), speed: Math.round(c.speed),
      })),
    };
  },
  ff(seconds) {
    let now = race.clockMs(performance.now());
    const end = now + seconds * 1000;
    const dt = STEP;
    while (now < end) {
      race.step(dt, now, input);
      now += dt * 1000;
    }
    race.timeBase = performance.now() - now;
    race._simNow = now;
    return this.state();
  },
};
