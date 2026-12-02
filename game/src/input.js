// Keyboard + mouse input. Keyboard drives the car; the mouse works the
// on-screen buttons (start, pause, restart, mute) and the menus.

export class Input {
  constructor() {
    this.keys = new Set();
    this.steer = 0; // -1..1, smoothed in the game loop
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = false;
    this._pressed = new Set(); // edge-triggered keys, consumed by the game
    this._listeners = [];
  }

  attach() {
    const down = (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        e.preventDefault();
      }
      if (!e.repeat) this._pressed.add(e.key.toLowerCase());
      this.keys.add(e.key.toLowerCase());
    };
    const up = (e) => this.keys.delete(e.key.toLowerCase());
    const blur = () => { this.keys.clear(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    this._listeners.push(['keydown', down], ['keyup', up], ['blur', blur]);
  }

  detach() {
    for (const [type, fn] of this._listeners) window.removeEventListener(type, fn);
    this._listeners = [];
  }

  // True once, the frame after the key went down.
  pressed(key) {
    return this._pressed.has(key.toLowerCase());
  }

  endFrame() {
    this._pressed.clear();
  }

  // Poll the held keys into car controls. Called every frame.
  poll() {
    const k = this.keys;
    const left = k.has('arrowleft') || k.has('a');
    const right = k.has('arrowright') || k.has('d');
    const up = k.has('arrowup') || k.has('w');
    const down = k.has('arrowdown') || k.has('s');
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    this.steer += (target - this.steer) * 0.35;
    if (Math.abs(this.steer) < 0.02 && target === 0) this.steer = 0;
    this.throttle = up ? 1 : 0;
    this.brake = down ? 1 : 0;
    this.handbrake = k.has(' ');
  }
}

// Wire a DOM button (mouse or touch) to a handler, with a pressed look.
export function bindButton(el, handler) {
  el.addEventListener('click', (e) => {
    e.preventDefault();
    handler();
  });
}
