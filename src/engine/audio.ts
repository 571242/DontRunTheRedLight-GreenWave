export class GameAudio {
  private ctx: AudioContext | null = null;
  private muted = false;
  private unlocked = false;

  // Continuous engine hum nodes (created lazily after user gesture)
  private engineOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  private ensure(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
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

  /** Call from user gesture handlers (pointerdown / keydown / click) to satisfy browser autoplay policy. */
  public unlock(): void {
    this.unlocked = true;
    if (!this.muted) {
      this.ensure();
    }
  }

  private ensureEngineNodes(ctx: AudioContext): boolean {
    if (this.engineOsc && this.engineFilter && this.engineGain) {
      return true;
    }
    try {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(54, ctx.currentTime);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(180, ctx.currentTime);
      filter.Q.setValueAtTime(1.2, ctx.currentTime);

      gain.gain.setValueAtTime(0.0001, ctx.currentTime);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime);

      this.engineOsc = osc;
      this.engineFilter = filter;
      this.engineGain = gain;
      return true;
    } catch {
      return false;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (m) {
      this.silenceContinuous(true);
      if (this.ctx && this.ctx.state === 'running') {
        try {
          void this.ctx.suspend().catch(() => {});
        } catch {
          // ignore
        }
      }
    } else if (this.ctx && this.ctx.state === 'suspended' && this.unlocked) {
      try {
        void this.ctx.resume().catch(() => {});
      } catch {
        // ignore
      }
    }
  }

  /** Smoothly updates the continuous engine hum pitch, filter cutoff, and gain from vehicle speed. */
  public updateEngine(speedMps: number, active: boolean, coasting: boolean): void {
    if (this.muted || !this.unlocked || !active) {
      this.silenceContinuous(this.muted);
      return;
    }
    if (!this.ctx || this.ctx.state !== 'running') {
      return;
    }
    if (!this.ensureEngineNodes(this.ctx) || !this.engineOsc || !this.engineFilter || !this.engineGain) {
      return;
    }

    try {
      const now = this.ctx.currentTime;
      const clampedSpeed = Math.max(0, Math.min(speedMps, 26));
      const speedNorm = clampedSpeed / 22;
      const coastPitchFactor = coasting ? 0.86 : 1.0;
      const targetFreq = (52 + clampedSpeed * 4.4) * coastPitchFactor;
      const targetCutoff = (165 + clampedSpeed * 18) * (coasting ? 0.78 : 1.0);
      const targetGain =
        clampedSpeed < 0.25
          ? 0.0001
          : Math.min(0.052, (0.012 + speedNorm * 0.036) * (coasting ? 0.75 : 1.0));

      this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.06);
      this.engineFilter.frequency.setTargetAtTime(targetCutoff, now, 0.06);
      this.engineGain.gain.setTargetAtTime(targetGain, now, 0.06);
    } catch {
      // ignore audio scheduling errors
    }
  }

  /** Silences continuous engine hum cleanly (immediately when muting, or quick ramp on pause/reset/finish). */
  public silenceContinuous(immediate = false): void {
    if (!this.ctx || !this.engineGain) return;
    try {
      const now = this.ctx.currentTime;
      this.engineGain.gain.cancelScheduledValues(now);
      if (immediate) {
        this.engineGain.gain.setValueAtTime(0.0001, now);
      } else {
        this.engineGain.gain.setTargetAtTime(0.0001, now, 0.025);
      }
    } catch {
      // ignore
    }
  }

  /** Soft low-pass filtered downward glide cue when coasting activates while moving. */
  public playCoastCue(): void {
    if (!this.unlocked) return;
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(310, now);
      osc.frequency.exponentialRampToValueAtTime(165, now + 0.19);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(480, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.19);

      gain.gain.setValueAtTime(0.0008, now);
      gain.gain.exponentialRampToValueAtTime(0.045, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.21);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.23);
    } catch {
      // ignore
    }
  }

  public dispose(): void {
    this.silenceContinuous(true);
    try {
      this.engineOsc?.stop();
    } catch {
      // ignore
    }
    try {
      this.engineOsc?.disconnect();
      this.engineFilter?.disconnect();
      this.engineGain?.disconnect();
    } catch {
      // ignore
    }
    this.engineOsc = null;
    this.engineFilter = null;
    this.engineGain = null;

    if (this.ctx) {
      try {
        void this.ctx.close().catch(() => {});
      } catch {
        // ignore
      }
      this.ctx = null;
    }
  }

  public playGreenWave(combo: number): void {
    const ctx = this.ensure();
    if (!ctx) return;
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
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playRedStop(): void {
    const ctx = this.ensure();
    if (!ctx) return;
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
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playSelect(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playFinish(won: boolean): void {
    const ctx = this.ensure();
    if (!ctx) return;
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
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.48);
    });
  }
}
