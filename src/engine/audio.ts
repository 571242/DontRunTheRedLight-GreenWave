export interface DrivingAudioState {
  speedMps: number;
  maxSpeedMps: number;
  coasting: boolean;
  greenCombo: number;
  active: boolean;
  finished: boolean;
}

export class GameAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private unlocked = false;
  private disposed = false;

  // Level atmosphere parameters
  private difficulty = 1;
  private hasFog = false;

  // Continuous engine hum nodes
  private continuousReady = false;
  private engineOscMain: OscillatorNode | null = null;
  private engineOscSub: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  // Procedural rain ambience nodes (AudioBuffer-based, no ScriptProcessorNode)
  private rainBuffer: AudioBuffer | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;

  // Harmonic green-wave combo synth pad nodes
  private padOscs: OscillatorNode[] = [];
  private padFilter: BiquadFilterNode | null = null;
  private padGain: GainNode | null = null;

  // Coasting edge-trigger state
  private wasCoasting = false;
  private lastCoastCueAt = 0;

  private ensure(): AudioContext | null {
    if (this.disposed || this.muted || typeof window === 'undefined') return null;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.setValueAtTime(this.muted ? 0 : 1, this.ctx.currentTime);
        this.masterGain.connect(this.ctx.destination);
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      try {
        void this.ctx.resume().catch(() => {});
      } catch {
        return null;
      }
    }
    return this.ctx;
  }

  private ensureContinuousBuses(ctx: AudioContext): void {
    if (this.continuousReady || !this.masterGain) return;
    try {
      const now = ctx.currentTime;

      // 1. Speed-reactive engine hum bus
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.setValueAtTime(140, now);
      engineFilter.Q.setValueAtTime(1.4, now);

      const engineGain = ctx.createGain();
      engineGain.gain.setValueAtTime(0, now);

      const engineOscMain = ctx.createOscillator();
      engineOscMain.type = 'sawtooth';
      engineOscMain.frequency.setValueAtTime(52, now);

      const engineOscSub = ctx.createOscillator();
      engineOscSub.type = 'triangle';
      engineOscSub.frequency.setValueAtTime(26, now);

      const subMix = ctx.createGain();
      subMix.gain.setValueAtTime(0.65, now);

      engineOscMain.connect(engineFilter);
      engineOscSub.connect(subMix);
      subMix.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(this.masterGain);

      engineOscMain.start(now);
      engineOscSub.start(now);

      this.engineOscMain = engineOscMain;
      this.engineOscSub = engineOscSub;
      this.engineFilter = engineFilter;
      this.engineGain = engineGain;

      // 2. Procedural white-noise rain ambience bus via reusable AudioBuffer
      if (!this.rainBuffer) {
        const sampleRate = ctx.sampleRate || 44100;
        const length = Math.floor(sampleRate * 2);
        const noiseBuffer = ctx.createBuffer(1, length, sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < length; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        this.rainBuffer = noiseBuffer;
      }

      const rainSource = ctx.createBufferSource();
      rainSource.buffer = this.rainBuffer;
      rainSource.loop = true;

      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.setValueAtTime(950, now);
      rainFilter.Q.setValueAtTime(0.75, now);

      const rainGain = ctx.createGain();
      rainGain.gain.setValueAtTime(0, now);

      rainSource.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(this.masterGain);
      rainSource.start(now);

      this.rainSource = rainSource;
      this.rainFilter = rainFilter;
      this.rainGain = rainGain;

      // 3. Harmonic green-wave combo synth pad bus (D minor 9 voicing)
      const padFilter = ctx.createBiquadFilter();
      padFilter.type = 'lowpass';
      padFilter.frequency.setValueAtTime(620, now);
      padFilter.Q.setValueAtTime(0.8, now);

      const padGain = ctx.createGain();
      padGain.gain.setValueAtTime(0, now);

      const baseFreqs = [146.83, 220.0, 261.63, 329.63]; // D3, A3, C4, E4
      const oscs: OscillatorNode[] = [];
      for (let i = 0; i < baseFreqs.length; i++) {
        const osc = ctx.createOscillator();
        osc.type = i % 2 === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(baseFreqs[i], now);
        osc.detune.setValueAtTime((i - 1.5) * 4, now);
        osc.connect(padFilter);
        osc.start(now);
        oscs.push(osc);
      }

      padFilter.connect(padGain);
      padGain.connect(this.masterGain);

      this.padOscs = oscs;
      this.padFilter = padFilter;
      this.padGain = padGain;

      this.continuousReady = true;
    } catch {
      // ignore Web Audio initialization errors in headless/restricted environments
    }
  }

  /** Call from user gesture handlers (pointerdown / keydown / click) to satisfy browser autoplay policy. */
  public unlock(): void {
    this.unlocked = true;
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;
    this.ensureContinuousBuses(ctx);
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx && this.masterGain) {
      try {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(m ? 0 : 1, now, 0.03);
        if (!m && this.unlocked && this.ctx.state === 'suspended') {
          void this.ctx.resume().catch(() => {});
        }
      } catch {
        // ignore
      }
    }
  }

  public configureLevel(difficulty: number, hasFog: boolean): void {
    this.difficulty = difficulty;
    this.hasFog = hasFog;
  }

  public updateDrivingState(state: DrivingAudioState): void {
    if (this.disposed || this.muted || !this.unlocked || !this.ctx || this.ctx.state !== 'running') {
      this.wasCoasting = state.coasting;
      return;
    }

    if (!this.continuousReady) {
      this.ensureContinuousBuses(this.ctx);
    }
    if (!this.continuousReady) return;

    try {
      const now = this.ctx.currentTime;
      const speedRatio = Math.max(0, Math.min(1, state.speedMps / Math.max(state.maxSpeedMps, 1)));

      // Engine hum tracks vehicle speed and dips gently during coasting
      if (this.engineOscMain && this.engineOscSub && this.engineFilter && this.engineGain) {
        const coastDip = state.coasting ? 0.86 : 1.0;
        const mainFreq = (48 + speedRatio * 74) * coastDip;
        this.engineOscMain.frequency.setTargetAtTime(mainFreq, now, 0.08);
        this.engineOscSub.frequency.setTargetAtTime(mainFreq * 0.5, now, 0.08);
        this.engineFilter.frequency.setTargetAtTime((120 + speedRatio * 290) * coastDip, now, 0.09);

        const targetEngineGain = state.finished
          ? 0
          : state.active
            ? 0.012 + speedRatio * (state.coasting ? 0.018 : 0.032)
            : 0.008;
        this.engineGain.gain.setTargetAtTime(targetEngineGain, now, 0.1);
      }

      // Coasting deceleration cue on Space press while moving
      if (state.coasting && !this.wasCoasting && state.speedMps >= 1.5 && !state.finished) {
        if (now - this.lastCoastCueAt > 0.35) {
          this.lastCoastCueAt = now;
          this.playCoastCue(speedRatio);
        }
      }
      this.wasCoasting = state.coasting;

      // Rainstorm ambience scales with level difficulty & fog
      if (this.rainFilter && this.rainGain) {
        const targetRainGain = 0.012 + this.difficulty * 0.009 + (this.hasFog ? 0.008 : 0);
        const targetRainFreq = 1150 - this.difficulty * 115;
        this.rainFilter.frequency.setTargetAtTime(Math.max(520, targetRainFreq), now, 0.25);
        this.rainGain.gain.setTargetAtTime(targetRainGain, now, 0.22);
      }

      // Combo harmonic synth pads swell on green-wave combos >= 2
      if (this.padFilter && this.padGain && this.padOscs.length === 4) {
        if (state.greenCombo >= 2 && !state.finished) {
          const tier = Math.min(state.greenCombo - 1, 5);
          const transpose = Math.pow(2, Math.min(tier - 1, 4) * (2 / 12)); // gentle whole-step lift
          const baseFreqs = [146.83, 220.0, 261.63, 329.63];
          for (let i = 0; i < 4; i++) {
            this.padOscs[i].frequency.setTargetAtTime(baseFreqs[i] * transpose, now, 0.22);
          }
          this.padFilter.frequency.setTargetAtTime(520 + tier * 170, now, 0.2);
          this.padGain.gain.setTargetAtTime(0.016 + tier * 0.006, now, 0.22);
        } else {
          this.padGain.gain.setTargetAtTime(0, now, 0.18);
        }
      }
    } catch {
      // ignore audio scheduling errors
    }
  }

  /** Silences continuous engine and combo pad buses cleanly on finish/reset. */
  public silenceContinuous(immediate = false): void {
    if (!this.ctx || !this.continuousReady) return;
    try {
      const now = this.ctx.currentTime;
      const tc = immediate ? 0.005 : 0.04;
      this.engineGain?.gain.cancelScheduledValues(now);
      this.engineGain?.gain.setTargetAtTime(0, now, tc);
      this.padGain?.gain.cancelScheduledValues(now);
      this.padGain?.gain.setTargetAtTime(0, now, tc);
    } catch {
      // ignore
    }
  }

  public reset(): void {
    this.wasCoasting = false;
    this.silenceContinuous(false);
  }

  public dispose(): void {
    this.disposed = true;
    const safeStop = (node: { stop: () => void; disconnect: () => void } | null) => {
      if (!node) return;
      try {
        node.stop();
      } catch {
        // already stopped
      }
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    };

    safeStop(this.engineOscMain);
    safeStop(this.engineOscSub);
    safeStop(this.rainSource);
    for (const osc of this.padOscs) {
      safeStop(osc);
    }

    this.engineOscMain = null;
    this.engineOscSub = null;
    this.engineFilter = null;
    this.engineGain = null;
    this.rainSource = null;
    this.rainFilter = null;
    this.rainGain = null;
    this.rainBuffer = null;
    this.padOscs = [];
    this.padFilter = null;
    this.padGain = null;
    this.continuousReady = false;

    if (this.ctx) {
      try {
        void this.ctx.close().catch(() => {});
      } catch {
        // ignore
      }
      this.ctx = null;
    }
    this.masterGain = null;
  }

  private playCoastCue(speedRatio: number): void {
    if (!this.unlocked) return;
    const ctx = this.ensure();
    if (!ctx || !this.masterGain) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      const startFreq = 260 + speedRatio * 120;
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(120, startFreq * 0.56), now + 0.19);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(480, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.19);

      gain.gain.setValueAtTime(0.0008, now);
      gain.gain.exponentialRampToValueAtTime(0.04, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.21);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.23);
    } catch {
      // ignore
    }
  }

  public playGreenWave(combo: number): void {
    const ctx = this.ensure();
    if (!ctx || !this.masterGain) return;
    this.ensureContinuousBuses(ctx);
    const base = 520 + Math.min(combo, 6) * 90;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.28, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playRedStop(): void {
    const ctx = this.ensure();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.2);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.07, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playSelect(): void {
    const ctx = this.ensure();
    if (!ctx || !this.masterGain) return;
    this.ensureContinuousBuses(ctx);
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playFinish(won: boolean): void {
    const ctx = this.ensure();
    if (!ctx || !this.masterGain) return;
    const notes = won ? [523.25, 659.25, 783.99, 1046.5] : [330, 293.66, 246.94];
    notes.forEach((f, idx) => {
      const now = ctx.currentTime + idx * 0.09;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.1, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(now);
      osc.stop(now + 0.48);
    });
  }
}
