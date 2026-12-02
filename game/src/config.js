// Ember Ridge Grand Prix — tuning constants, palette and car roster.
// One job: every number the rest of the game agrees on, in one place.

export const WORLD = { width: 2600, height: 1700 };

// Canvas the game draws into (logical pixels; the page scales it to fit).
export const VIEW = { width: 1280, height: 720 };

// Track: a closed Catmull-Rom loop through these control points, in order.
// The first two points form the start/finish straight, and sample 0 sits
// mid-straight, so the grid behind the line is on the straight too.
export const TRACK_POINTS = [
  [1100, 1420], [1700, 1400], [2100, 1280], [2320, 980],
  [2280, 620], [2000, 420], [1650, 500], [1450, 330],
  [1050, 300], [760, 420], [480, 620], [330, 950],
  [420, 1250], [520, 1400],
];
export const TRACK_HALF_WIDTH = 70; // asphalt half-width in world px
export const TRACK_SAMPLES = 720; // centerline samples around the loop
export const RUNOFF = 30; // gravel strip beyond the asphalt before the wall bites

// Race format.
export const RACE_LAPS = 3;
export const COUNTDOWN_MS = 3000; // three lights, one second apart

// Car physics (world px, seconds). Tuned so corners reward braking early:
// grip falls off a cliff once lateral load passes the tyre limit, and grass
// is slow, so the fast line is brake-early, carry speed, exit clean.
export const PHYSICS = {
  engineAccel: 640, // px/s^2 at full throttle on asphalt
  brakeDecel: 980, // px/s^2
  reverseAccel: 320,
  topSpeed: 660, // px/s (~275 km/h on the readout)
  reverseTopSpeed: 210,
  drag: 0.00042, // quadratic drag coefficient
  rollingDrag: 0.35, // linear drag
  gripAsphalt: 7.5, // lateral-velocity damping per second
  gripGrass: 3.2,
  gripDrift: 1.6, // handbrake held: the car slides
  steerMax: 0.62, // radians of wheel angle at standstill
  steerSpeedFalloff: 0.0014, // steering shrinks as speed rises
  turnRate: 3.7, // heading change per second at full lock, scaled by speed
  grassAccelFactor: 0.55,
  grassDrag: 1.4,
  wallBounce: 0.45, // speed kept after a wall scrape
  collideRestitution: 0.6,
};

// Speedometer: world px/s -> displayed km/h.
export const KMH_PER_PXS = 0.42;

// Four cars, four silhouettes and four handling characters. The player drives
// the Ember (balanced). AI cars differ so the field does not drive in a train:
// the Comet is fastest on straights but loose in corners, the Tortoise grips
// and brakes late, the Wasp is nimble but down on top speed.
export const CARS = [
  {
    id: 'ember', name: 'Ember', driver: 'You', color: '#ff5a3c', dark: '#b3270f',
    roof: '#ffd23e', topSpeed: 660, accel: 640, grip: 7.5, skill: 1.0, isPlayer: true,
  },
  {
    id: 'comet', name: 'Comet', driver: 'Vex', color: '#2f7bff', dark: '#123a8f',
    roof: '#bfe0ff', topSpeed: 690, accel: 610, grip: 6.4, skill: 0.97, isPlayer: false,
  },
  {
    id: 'tortoise', name: 'Tortoise', driver: 'Mara', color: '#22b573', dark: '#0d6e42',
    roof: '#d8ffe9', topSpeed: 645, accel: 660, grip: 8.6, skill: 0.98, isPlayer: false,
  },
  {
    id: 'wasp', name: 'Wasp', driver: 'Pip', color: '#ffd23e', dark: '#a67c00',
    roof: '#2b2b2b', topSpeed: 640, accel: 700, grip: 8.0, skill: 0.96, isPlayer: false,
  },
];

// Sunset desert palette: the track sits in a dusty ridge bowl at golden hour.
export const PALETTE = {
  ground: '#c98d4e',
  groundDark: '#b57a3e',
  groundLight: '#dba964',
  asphalt: '#3a3f4a',
  asphaltEdge: '#2c303a',
  asphaltCenter: '#454b58',
  curbRed: '#d63c2f',
  curbWhite: '#f2ede2',
  startWhite: '#f5f2e8',
  startBlack: '#191919',
  grassLine: '#8a6a35',
  tyre: '#1c1c1e',
  spark: '#ffd76a',
  dust: '#d9b078',
  sky: '#1a1210',
  hudPanel: 'rgba(12, 10, 14, 0.72)',
  hudText: '#f5efe4',
  hudAccent: '#ffb02e',
};
