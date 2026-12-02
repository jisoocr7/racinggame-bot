// Sound, all synthesised with WebAudio — no audio files. An engine hum
// whose pitch follows speed, a scrape noise, countdown beeps and a finish
// arpeggio. Everything is guarded: no gesture yet means no sound, never an
// error.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engineOsc = null;
    this.engineOsc2 = null;
    this.engineGain = null;
    this.noiseBuf = null;
    this.muted = false;
    this._scrape = null;
  }

  // Call from a user gesture (start button, first keypress).
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
      // Shared noise buffer for scrape / skid.
      const len = this.ctx.sampleRate * 0.5;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      // Engine: two detuned saws through a lowpass, gain by throttle.
      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc2 = this.ctx.createOscillator();
      this.engineOsc2.type = 'square';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;
      this.engineOsc.connect(filter);
      this.engineOsc2.connect(filter);
      filter.connect(this.engineGain);
      this.engineGain.connect(this.master);
      this.engineOsc.start();
      this.engineOsc2.start();
    } catch {
      this.ctx = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.5, this.ctx.currentTime, 0.05);
    }
  }

  // Called every frame while racing: engine pitch follows speed.
  engine(speedNorm, throttle) {
    if (!this.ctx || !this.engineOsc) return;
    const t = this.ctx.currentTime;
    const freq = 55 + speedNorm * 165 + throttle * 18;
    this.engineOsc.frequency.setTargetAtTime(freq, t, 0.06);
    this.engineOsc2.frequency.setTargetAtTime(freq * 0.5 + 3, t, 0.06);
    const gain = 0.05 + speedNorm * 0.06 + throttle * 0.03;
    this.engineGain.gain.setTargetAtTime(this.muted ? 0 : gain, t, 0.08);
  }

  engineOff() {
    if (!this.ctx || !this.engineGain) return;
    this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
  }

  beep(freq, dur = 0.12, type = 'sine', vol = 0.25) {
    if (!this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch { /* sound is decoration, never fatal */ }
  }

  countdownBeep(final) {
    this.beep(final ? 880 : 440, final ? 0.35 : 0.12, 'sine', 0.3);
  }

  scrape() {
    if (!this.ctx || this._scrape) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 900;
      const g = this.ctx.createGain();
      g.gain.value = 0.12;
      src.connect(filter);
      filter.connect(g);
      g.connect(this.master);
      src.start();
      this._scrape = { src, g };
    } catch { /* ignore */ }
  }

  scrapeOff() {
    if (!this._scrape) return;
    try {
      this._scrape.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      const s = this._scrape.src;
      setTimeout(() => { try { s.stop(); } catch { /* already stopped */ } }, 200);
    } catch { /* ignore */ }
    this._scrape = null;
  }

  fanfare() {
    if (!this.ctx) return;
    [523, 659, 784, 1047].forEach((f, i) => {
      setTimeout(() => this.beep(f, 0.22, 'triangle', 0.28), i * 130);
    });
  }
}
