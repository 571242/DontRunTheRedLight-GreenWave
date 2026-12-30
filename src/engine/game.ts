import {
  CONDITION_SPECS,
  VEHICLE_PHYSICS,
  edgeLengthMeters,
  getEffectiveCondition,
  getEffectiveSpeedLimit,
  getNodeMap,
  getOutgoingEdges,
  getSignalState
} from '../sim/physics';
import { computeAutonomousRivalRun, evaluateLevelBalance } from '../sim/solver';
import type { LevelBalanceReport, LevelSpec, RoadEdge, RoadNode, RouteSimulationResult } from '../sim/types';
import { GameAudio } from './audio';

export interface LiveTelemetry {
  elapsedSec: number;
  speedKmh: number;
  speedMps: number;
  greenCombo: number;
  redStops: number;
  stopPenaltySec: number;
  playerProgressPct: number;
  autoProgressPct: number;
  coasting: boolean;
  finished: boolean;
  won: boolean | null;
  levelId: string;
}

export interface FinishSummary {
  won: boolean;
  playerTimeSec: number;
  autoTimeSec: number;
  optimalTimeSec: number;
  naiveTimeSec: number;
  redStops: number;
  greenWaves: number;
  stopPenaltySec: number;
  playerPath: string[];
  optimalPath: string[];
}

interface FloatingPopup {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
}

interface TrailRingBuffer {
  x: Float32Array;
  y: Float32Array;
  braking: Uint8Array;
  head: number;
  count: number;
  sampleAcc: number;
  decayAcc: number;
}

interface RainDrop {
  nx: number;
  ny: number;
  speedMul: number;
  lenMul: number;
  alphaMul: number;
}

interface SpeedLine {
  angle: number;
  phase: number;
  speedMul: number;
  lengthMul: number;
  width: number;
}

const TRAIL_CAPACITY = 36;
const MAX_RAIN_DROPS = 180;
const SPEED_LINE_COUNT = 32;

function createTrailBuffer(capacity: number): TrailRingBuffer {
  return {
    x: new Float32Array(capacity),
    y: new Float32Array(capacity),
    braking: new Uint8Array(capacity),
    head: 0,
    count: 0,
    sampleAcc: 0,
    decayAcc: 0
  };
}

function resetTrailBuffer(buf: TrailRingBuffer): void {
  buf.head = 0;
  buf.count = 0;
  buf.sampleAcc = 0;
  buf.decayAcc = 0;
}

function pushTrailPoint(buf: TrailRingBuffer, wx: number, wy: number, braking: boolean): void {
  const cap = buf.x.length;
  buf.x[buf.head] = wx;
  buf.y[buf.head] = wy;
  buf.braking[buf.head] = braking ? 1 : 0;
  buf.head = (buf.head + 1) % cap;
  if (buf.count < cap) {
    buf.count++;
  }
}

export class GreenWaveGame {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private audio = new GameAudio();
  private level: LevelSpec;
  private nodeMap: Map<string, RoadNode>;
  private rivalRun: RouteSimulationResult;
  private balance: LevelBalanceReport;

  private onTelemetry: (t: LiveTelemetry) => void;
  private onFinish: (summary: FinishSummary) => void;

  // Player live state
  private elapsedSec = 0;
  private currentNodeId = '';
  private targetNodeId: string | null = null;
  private activeEdge: RoadEdge | null = null;
  private edgeDistM = 0;
  private edgeTotalM = 1;
  private speedMps = 0;
  private queuedNextNodeId: string | null = null;
  private launchDelayRemaining = 0;
  private waitingAtRed = false;
  private coastHeld = false;
  private finished = false;
  private won: boolean | null = null;

  private playerPath: string[] = [];
  private greenCombo = 0;
  private totalGreenWaves = 0;
  private redStops = 0;
  private stopPenaltySec = 0;
  private playerX = 0;
  private playerY = 0;
  private playerAngle = 0;

  // Coordinate transform (world meters -> canvas CSS px)
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;
  private popups: FloatingPopup[] = [];
  private animTimeSec = 0;
  private prevSpeedMps = 0;
  private speedLineIntensity = 0;
  private playerTrail: TrailRingBuffer = createTrailBuffer(TRAIL_CAPACITY);
  private rivalTrail: TrailRingBuffer = createTrailBuffer(TRAIL_CAPACITY);
  private rainDrops: RainDrop[] = [];
  private speedLines: SpeedLine[] = [];
  private rafId = 0;
  private lastTs = 0;
  private disposed = false;

  constructor(
    canvas: HTMLCanvasElement,
    level: LevelSpec,
    callbacks: {
      onTelemetry: (t: LiveTelemetry) => void;
      onFinish: (summary: FinishSummary) => void;
    }
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.onTelemetry = callbacks.onTelemetry;
    this.onFinish = callbacks.onFinish;
    this.level = level;
    this.nodeMap = getNodeMap(level);
    this.rivalRun = computeAutonomousRivalRun(level);
    this.balance = evaluateLevelBalance(level);

    this.initVisualPools();
    this.reset();
    this.bindEvents();
    this.handleResize();
    this.lastTs = performance.now();
    this.loop(this.lastTs);
  }

  private initVisualPools(): void {
    // Deterministic pre-allocated raindrop pool (reused across resize/reset)
    this.rainDrops = new Array<RainDrop>(MAX_RAIN_DROPS);
    let seed = 1337;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < MAX_RAIN_DROPS; i++) {
      this.rainDrops[i] = {
        nx: rand(),
        ny: rand(),
        speedMul: 0.78 + rand() * 0.48,
        lenMul: 0.72 + rand() * 0.6,
        alphaMul: 0.55 + rand() * 0.45
      };
    }

    // Pre-allocated edge speed-line pool for green-wave combos
    this.speedLines = new Array<SpeedLine>(SPEED_LINE_COUNT);
    for (let i = 0; i < SPEED_LINE_COUNT; i++) {
      const baseAngle = (i / SPEED_LINE_COUNT) * Math.PI * 2;
      this.speedLines[i] = {
        angle: baseAngle + (rand() - 0.5) * 0.14,
        phase: rand(),
        speedMul: 0.75 + rand() * 0.6,
        lengthMul: 0.75 + rand() * 0.55,
        width: 1.2 + rand() * 1.4
      };
    }
  }

  public getAudio(): GameAudio {
    return this.audio;
  }

  public getBalanceReport(): LevelBalanceReport {
    return this.balance;
  }

  public loadLevel(level: LevelSpec): void {
    this.level = level;
    this.nodeMap = getNodeMap(level);
    this.rivalRun = computeAutonomousRivalRun(level);
    this.balance = evaluateLevelBalance(level);
    this.reset();
    this.computeTransform();
  }

  public reset(): void {
    const origin = this.nodeMap.get(this.level.originId)!;
    this.elapsedSec = 0;
    this.currentNodeId = this.level.originId;
    this.targetNodeId = null;
    this.activeEdge = null;
    this.edgeDistM = 0;
    this.edgeTotalM = 1;
    this.speedMps = 0;
    this.queuedNextNodeId = null;
    this.launchDelayRemaining = 0;
    this.waitingAtRed = false;
    this.coastHeld = false;
    this.finished = false;
    this.won = null;
    this.playerPath = [this.level.originId];
    this.greenCombo = 0;
    this.totalGreenWaves = 0;
    this.redStops = 0;
    this.stopPenaltySec = 0;
    this.playerX = origin.x;
    this.playerY = origin.y;
    this.playerAngle = 0;
    this.prevSpeedMps = 0;
    this.speedLineIntensity = 0;
    this.popups = [];
    resetTrailBuffer(this.playerTrail);
    resetTrailBuffer(this.rivalTrail);
    this.audio.silenceContinuous();

    // Auto-select first branch toward destination if there is only one outgoing edge
    const outs = this.getChoiceNodes(this.currentNodeId);
    if (outs.length === 1) {
      this.chooseNextNode(outs[0].toNodeId);
    }
    this.emitTelemetry();
  }

  public getChoiceNodes(fromNodeId: string): Array<{ edge: RoadEdge; toNodeId: string; node: RoadNode }> {
    const prevNodeId = this.playerPath.length >= 2 ? this.playerPath[this.playerPath.length - 2] : null;
    const all = getOutgoingEdges(this.level, fromNodeId)
      .map((item) => ({ ...item, node: this.nodeMap.get(item.toNodeId)! }))
      .filter((x) => Boolean(x.node));
    const forwardOnly = all.filter((x) => x.toNodeId !== prevNodeId);
    return forwardOnly.length > 0 ? forwardOnly : all;
  }

  public chooseNextNode(nodeId: string): boolean {
    if (this.finished) return false;
    const anchor = this.targetNodeId ?? this.currentNodeId;
    const choices = this.getChoiceNodes(anchor);
    const match = choices.find((c) => c.toNodeId === nodeId);
    if (!match) return false;

    this.audio.playSelect();
    if (!this.targetNodeId) {
      this.startSegment(this.currentNodeId, match.toNodeId, match.edge);
    } else {
      this.queuedNextNodeId = match.toNodeId;
    }
    return true;
  }

  /** Programmatically follow a full node sequence (used by automated smoke tests or demo replay) */
  public autoDriveOptimal(): void {
    if (this.balance.optimalPath.length < 2) return;
    this.reset();
    this.autoQueue = this.balance.optimalPath.slice(1);
    const first = this.autoQueue.shift();
    if (first) this.chooseNextNode(first);
  }
  private autoQueue: string[] = [];

  public getSnapshot(): Record<string, unknown> {
    return {
      levelId: this.level.id,
      elapsedSec: Number(this.elapsedSec.toFixed(2)),
      speedMps: Number(this.speedMps.toFixed(2)),
      currentNodeId: this.currentNodeId,
      targetNodeId: this.targetNodeId,
      finished: this.finished,
      won: this.won,
      redStops: this.redStops,
      greenWaves: this.totalGreenWaves,
      playerPath: [...this.playerPath],
      balancePassed: this.balance.passed
    };
  }

  private startSegment(fromId: string, toId: string, edge: RoadEdge): void {
    const a = this.nodeMap.get(fromId)!;
    const b = this.nodeMap.get(toId)!;
    this.currentNodeId = fromId;
    this.targetNodeId = toId;
    this.activeEdge = edge;
    this.edgeDistM = 0;
    this.edgeTotalM = Math.max(1, edgeLengthMeters(a, b));
    this.playerAngle = Math.atan2(b.y - a.y, b.x - a.x);
    this.waitingAtRed = false;
  }

  private addPopup(x: number, y: number, text: string, color: string): void {
    this.popups.push({ x, y, text, color, age: 0 });
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.canvas.addEventListener('pointerdown', this.handleCanvasClick);
  }

  private handleResize = (): void => {
    const parent = this.canvas.parentElement;
    const w = Math.max(parent?.clientWidth ?? 960, 320);
    const h = Math.max(parent?.clientHeight ?? 540, 280);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.computeTransform();
  };

  private computeTransform(): void {
    const w = this.canvas.clientWidth || 960;
    const h = this.canvas.clientHeight || 540;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of this.level.nodes) {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y);
      maxY = Math.max(maxY, n.y);
    }
    const padX = 76;
    const padY = 86;
    const spanX = Math.max(maxX - minX, 100);
    const spanY = Math.max(maxY - minY, 100);
    this.scale = Math.min((w - padX * 2) / spanX, (h - padY * 2) / spanY);
    this.offsetX = (w - spanX * this.scale) * 0.5 - minX * this.scale;
    this.offsetY = (h - spanY * this.scale) * 0.5 - minY * this.scale;
  }

  private toScreen(wx: number, wy: number): [number, number] {
    return [wx * this.scale + this.offsetX, wy * this.scale + this.offsetY];
  }

  private handleCanvasClick = (e: PointerEvent): void => {
    this.audio.unlock();
    if (this.finished) return;
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const anchor = this.targetNodeId ?? this.currentNodeId;
    const choices = this.getChoiceNodes(anchor);
    let best: { toNodeId: string; dist: number } | null = null;
    for (const c of choices) {
      const [nx, ny] = this.toScreen(c.node.x, c.node.y);
      const d = Math.hypot(sx - nx, sy - ny);
      if (d < 46 && (!best || d < best.dist)) {
        best = { toNodeId: c.toNodeId, dist: d };
      }
    }
    if (best) {
      this.autoQueue = [];
      this.chooseNextNode(best.toNodeId);
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    this.audio.unlock();
    if (e.code === 'Space') {
      e.preventDefault();
      const wasCoasting = this.coastHeld;
      this.coastHeld = true;
      if (!wasCoasting && !this.finished && !this.waitingAtRed && this.speedMps > 1.5) {
        this.audio.playCoastCue();
      }
      return;
    }
    if (e.code === 'KeyR') {
      this.autoQueue = [];
      this.reset();
      return;
    }

    // Directional branch selection (WASD / Arrows)
    let dirX = 0;
    let dirY = 0;
    if (e.code === 'KeyW' || e.code === 'ArrowUp') dirY = -1;
    else if (e.code === 'KeyS' || e.code === 'ArrowDown') dirY = 1;
    else if (e.code === 'KeyA' || e.code === 'ArrowLeft') dirX = -1;
    else if (e.code === 'KeyD' || e.code === 'ArrowRight') dirX = 1;
    else return;

    e.preventDefault();
    const anchorId = this.targetNodeId ?? this.currentNodeId;
    const anchorNode = this.nodeMap.get(anchorId);
    if (!anchorNode) return;
    const choices = this.getChoiceNodes(anchorId);
    let bestId: string | null = null;
    let bestDot = 0.25;
    for (const c of choices) {
      const vx = c.node.x - anchorNode.x;
      const vy = c.node.y - anchorNode.y;
      const len = Math.hypot(vx, vy) || 1;
      const dot = (vx / len) * dirX + (vy / len) * dirY;
      if (dot > bestDot) {
        bestDot = dot;
        bestId = c.toNodeId;
      }
    }
    if (bestId) {
      this.autoQueue = [];
      this.chooseNextNode(bestId);
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
      this.coastHeld = false;
    }
  };

  private getRivalPositionAt(t: number): { x: number; y: number; progress: number } {
    const tl = this.rivalRun.timeline;
    if (tl.length === 0) {
      const o = this.nodeMap.get(this.level.originId)!;
      return { x: o.x, y: o.y, progress: 0 };
    }
    if (t >= this.rivalRun.totalTimeSec) {
      const last = tl[tl.length - 1];
      return { x: last.x, y: last.y, progress: 1 };
    }
    for (let i = 0; i < tl.length - 1; i++) {
      const a = tl[i];
      const b = tl[i + 1];
      if (t >= a.t && t <= b.t) {
        const ratio = (t - a.t) / Math.max(b.t - a.t, 0.001);
        return {
          x: a.x + (b.x - a.x) * ratio,
          y: a.y + (b.y - a.y) * ratio,
          progress: Math.min(1, t / Math.max(this.rivalRun.totalTimeSec, 0.1))
        };
      }
    }
    const last = tl[tl.length - 1];
    return { x: last.x, y: last.y, progress: 1 };
  }

  private updatePhysics(dt: number): void {
    if (this.finished) return;

    // Start clock once player picks first direction or is moving
    if (this.targetNodeId || this.elapsedSec > 0) {
      this.elapsedSec += dt;
    }

    if (!this.targetNodeId || !this.activeEdge) {
      this.speedMps = Math.max(0, this.speedMps - VEHICLE_PHYSICS.comfortDecelMps2 * dt);
      return;
    }

    const fromNode = this.nodeMap.get(this.currentNodeId)!;
    const toNode = this.nodeMap.get(this.targetNodeId)!;

    if (this.launchDelayRemaining > 0) {
      this.launchDelayRemaining = Math.max(0, this.launchDelayRemaining - dt);
      this.stopPenaltySec += dt;
      this.speedMps = 0;
      return;
    }

    const limit = getEffectiveSpeedLimit(this.activeEdge, this.elapsedSec);
    const rem = this.edgeTotalM - this.edgeDistM;
    let targetSpeed = this.coastHeld ? Math.max(VEHICLE_PHYSICS.minCruiseSpeedMps, limit * 0.45) : limit;

    if (toNode.signal) {
      const sig = getSignalState(toNode.signal, this.elapsedSec);
      const stopDist = (this.speedMps * this.speedMps) / (2 * VEHICLE_PHYSICS.comfortDecelMps2) + 4.0;
      if (!sig.isGreen && rem <= stopDist) {
        targetSpeed = 0;
      }
    }

    if (this.speedMps < targetSpeed) {
      this.speedMps = Math.min(targetSpeed, this.speedMps + VEHICLE_PHYSICS.maxAccelMps2 * dt);
    } else if (this.speedMps > targetSpeed) {
      const decel = targetSpeed === 0 ? VEHICLE_PHYSICS.comfortDecelMps2 : VEHICLE_PHYSICS.coastDecelMps2;
      this.speedMps = Math.max(targetSpeed, this.speedMps - decel * dt);
    }

    this.edgeDistM += this.speedMps * dt;
    const ratio = Math.min(1, this.edgeDistM / this.edgeTotalM);
    this.playerX = fromNode.x + (toNode.x - fromNode.x) * ratio;
    this.playerY = fromNode.y + (toNode.y - fromNode.y) * ratio;

    // Check red light hold right at junction stop line
    if (toNode.signal && this.edgeDistM >= this.edgeTotalM - 2.5) {
      const sig = getSignalState(toNode.signal, this.elapsedSec);
      if (!sig.isGreen) {
        if (!this.waitingAtRed) {
          this.waitingAtRed = true;
          this.redStops++;
          this.greenCombo = 0;
          this.audio.playRedStop();
          this.addPopup(toNode.x, toNode.y - 18, '红灯刹停！启动损耗', '#ff4d6d');
        }
        this.speedMps = 0;
        this.edgeDistM = this.edgeTotalM - 2.5;
        this.stopPenaltySec += dt;
        return;
      } else if (this.waitingAtRed) {
        this.waitingAtRed = false;
        this.launchDelayRemaining = VEHICLE_PHYSICS.stopLaunchDelaySec;
        return;
      }
    }

    // Arrived at junction!
    if (this.edgeDistM >= this.edgeTotalM) {
      this.currentNodeId = this.targetNodeId;
      this.playerPath.push(this.currentNodeId);
      this.playerX = toNode.x;
      this.playerY = toNode.y;

      if (toNode.signal && this.speedMps >= 7.0) {
        this.greenCombo++;
        this.totalGreenWaves++;
        this.audio.playGreenWave(this.greenCombo);
        this.addPopup(toNode.x, toNode.y - 18, `绿波连过 ×${this.greenCombo}`, '#38e8ff');
      }

      this.targetNodeId = null;
      this.activeEdge = null;

      if (this.currentNodeId === this.level.destinationId) {
        this.finished = true;
        this.won = this.elapsedSec <= this.rivalRun.totalTimeSec;
        this.audio.silenceContinuous();
        this.audio.playFinish(this.won);
        this.onFinish({
          won: this.won,
          playerTimeSec: Number(this.elapsedSec.toFixed(2)),
          autoTimeSec: this.rivalRun.totalTimeSec,
          optimalTimeSec: this.balance.tOpt,
          naiveTimeSec: this.balance.tNaive,
          redStops: this.redStops,
          greenWaves: this.totalGreenWaves,
          stopPenaltySec: Number(this.stopPenaltySec.toFixed(1)),
          playerPath: [...this.playerPath],
          optimalPath: [...this.balance.optimalPath]
        });
        return;
      }

      // Immediately continue if player pre-queued next turn or autoQueue has steps
      const nextQueued = this.queuedNextNodeId ?? this.autoQueue.shift() ?? null;
      this.queuedNextNodeId = null;
      const choices = this.getChoiceNodes(this.currentNodeId);
      if (nextQueued) {
        const match = choices.find((c) => c.toNodeId === nextQueued);
        if (match) {
          this.startSegment(this.currentNodeId, match.toNodeId, match.edge);
          return;
        }
      }
      if (choices.length === 1) {
        this.startSegment(this.currentNodeId, choices[0].toNodeId, choices[0].edge);
      }
    }
  }

  private emitTelemetry(): void {
    const dest = this.nodeMap.get(this.level.destinationId)!;
    const origin = this.nodeMap.get(this.level.originId)!;
    const fullDist = Math.max(1, edgeLengthMeters(origin, dest));
    const remDist = edgeLengthMeters({ id: 'p', x: this.playerX, y: this.playerY }, dest);
    const playerProgressPct = this.finished ? 100 : Math.max(0, Math.min(99, Math.round((1 - remDist / fullDist) * 100)));
    const rival = this.getRivalPositionAt(this.elapsedSec);

    this.onTelemetry({
      elapsedSec: this.elapsedSec,
      speedKmh: Math.round(this.speedMps * 3.6),
      speedMps: this.speedMps,
      greenCombo: this.greenCombo,
      redStops: this.redStops,
      stopPenaltySec: this.stopPenaltySec,
      playerProgressPct,
      autoProgressPct: Math.round(rival.progress * 100),
      coasting: this.coastHeld,
      finished: this.finished,
      won: this.won,
      levelId: this.level.id
    });
  }

  private isVisible(wx: number, wy: number): boolean {
    if (this.level.visibilityRadiusM === null) return true;
    return Math.hypot(wx - this.playerX, wy - this.playerY) <= this.level.visibilityRadiusM;
  }

  private getRainStormFactor(): number {
    const diffNorm = Math.max(0, Math.min(1, (this.level.difficulty - 1) / 4));
    const fogBoost =
      this.level.visibilityRadiusM === null
        ? 0
        : Math.max(0, Math.min(1, (260 - this.level.visibilityRadiusM) / 140));
    return Math.min(1, diffNorm * 0.65 + fogBoost * 0.55);
  }

  private updateTrailBuffer(
    buf: TrailRingBuffer,
    wx: number,
    wy: number,
    moving: boolean,
    braking: boolean,
    dt: number,
    intervalSec: number
  ): void {
    if (moving) {
      buf.decayAcc = 0;
      buf.sampleAcc += dt;
      if (buf.sampleAcc >= intervalSec) {
        buf.sampleAcc = 0;
        if (buf.count > 0) {
          const lastIdx = (buf.head - 1 + buf.x.length) % buf.x.length;
          const distSq = (wx - buf.x[lastIdx]) ** 2 + (wy - buf.y[lastIdx]) ** 2;
          if (distSq < 0.25) return;
        }
        pushTrailPoint(buf, wx, wy, braking);
      }
    } else if (buf.count > 0) {
      buf.decayAcc += dt;
      if (buf.decayAcc >= 0.045) {
        buf.decayAcc = 0;
        buf.count--;
      }
    }
  }

  private updateVisualEffects(dt: number): void {
    this.animTimeSec += dt;

    // Update raindrop normalized coordinates (zero allocations)
    const storm = this.getRainStormFactor();
    const activeDrops = Math.round(28 + storm * (MAX_RAIN_DROPS - 28));
    const vyBase = 0.72 + storm * 0.82;
    const vxBase = -vyBase * (0.2 + storm * 0.12);
    for (let i = 0; i < activeDrops; i++) {
      const drop = this.rainDrops[i];
      drop.nx += vxBase * drop.speedMul * dt;
      drop.ny += vyBase * drop.speedMul * dt;
      if (drop.ny > 1.06) {
        drop.ny -= 1.12;
      }
      if (drop.nx < -0.06) {
        drop.nx += 1.12;
      }
    }

    // Update vehicle taillight trails
    const decelerating = this.speedMps < this.prevSpeedMps - 0.05;
    const playerBraking = this.coastHeld || this.waitingAtRed || decelerating;
    const playerMoving = !this.finished && this.speedMps > 0.35;
    this.updateTrailBuffer(this.playerTrail, this.playerX, this.playerY, playerMoving, playerBraking, dt, 0.032);
    this.prevSpeedMps = this.speedMps;

    const rival = this.getRivalPositionAt(this.elapsedSec);
    const rivalMoving = !this.finished && this.elapsedSec > 0.05 && rival.progress < 0.999;
    this.updateTrailBuffer(this.rivalTrail, rival.x, rival.y, rivalMoving, false, dt, 0.035);

    // Smoothly ramp green-wave edge speed lines (combo >= 2), decay rapidly on red-light stop
    let targetSpeedLines = 0;
    if (!this.finished && this.greenCombo >= 2 && this.speedMps > 2.0) {
      const comboFactor = Math.min(1, (this.greenCombo - 1) / 3);
      const speedFactor = Math.min(1, this.speedMps / 22);
      targetSpeedLines = comboFactor * (0.45 + 0.55 * speedFactor);
    }
    const rate = targetSpeedLines > this.speedLineIntensity ? 5.5 : 11.0;
    this.speedLineIntensity += (targetSpeedLines - this.speedLineIntensity) * Math.min(1, rate * dt);
    if (this.speedLineIntensity < 0.005) {
      this.speedLineIntensity = 0;
    }
  }

  private renderSignalHalos(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (let i = 0; i < this.level.nodes.length; i++) {
      const node = this.level.nodes[i];
      if (!node.signal || !this.isVisible(node.x, node.y)) continue;
      const [nx, ny] = this.toScreen(node.x, node.y);
      const sig = getSignalState(node.signal, this.elapsedSec);
      const pulse = 36 + Math.sin(this.animTimeSec * 3.1 + i * 1.37) * 5;
      const grad = ctx.createRadialGradient(nx, ny, 3, nx, ny, pulse);
      if (sig.isGreen) {
        grad.addColorStop(0, 'rgba(50, 245, 154, 0.30)');
        grad.addColorStop(0.45, 'rgba(50, 245, 154, 0.11)');
        grad.addColorStop(1, 'rgba(50, 245, 154, 0)');
      } else {
        grad.addColorStop(0, 'rgba(255, 77, 109, 0.32)');
        grad.addColorStop(0.45, 'rgba(255, 77, 109, 0.12)');
        grad.addColorStop(1, 'rgba(255, 77, 109, 0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(nx, ny, pulse, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private renderTrail(
    ctx: CanvasRenderingContext2D,
    buf: TrailRingBuffer,
    headWx: number,
    headWy: number,
    isPlayer: boolean
  ): void {
    if (buf.count < 1) return;
    const cap = buf.x.length;
    const startIdx = (buf.head - buf.count + cap) % cap;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < buf.count; i++) {
      const idx = (startIdx + i) % cap;
      const axW = buf.x[idx];
      const ayW = buf.y[idx];
      let bxW: number;
      let byW: number;
      if (i + 1 < buf.count) {
        const nextIdx = (startIdx + i + 1) % cap;
        bxW = buf.x[nextIdx];
        byW = buf.y[nextIdx];
      } else {
        bxW = headWx;
        byW = headWy;
      }

      if (!isPlayer && !this.isVisible(axW, ayW) && !this.isVisible(bxW, byW)) {
        continue;
      }

      const [ax, ay] = this.toScreen(axW, ayW);
      const [bx, by] = this.toScreen(bxW, byW);
      const t = (i + 1) / buf.count;
      const fade = t * t;

      if (isPlayer) {
        const braking = buf.braking[idx] === 1 || this.coastHeld;
        const r = 255;
        const g = braking ? 38 : 96;
        const b = braking ? 88 : 54;
        const coreAlpha = fade * (braking ? 0.92 : 0.72);
        const coreWidth = (braking ? 2.8 : 2.1) + t * (braking ? 5.0 : 3.8);

        // Soft neon outer bloom
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${coreAlpha * 0.38})`;
        ctx.lineWidth = coreWidth * 2.2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();

        // Crisp inner neon core
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${coreAlpha})`;
        ctx.lineWidth = coreWidth;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      } else {
        const coreAlpha = fade * 0.7;
        const coreWidth = 1.9 + t * 3.4;

        ctx.strokeStyle = `rgba(208, 138, 255, ${coreAlpha * 0.35})`;
        ctx.lineWidth = coreWidth * 2.1;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();

        ctx.strokeStyle = `rgba(208, 138, 255, ${coreAlpha})`;
        ctx.lineWidth = coreWidth;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private renderRain(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const storm = this.getRainStormFactor();
    const activeDrops = Math.round(28 + storm * (MAX_RAIN_DROPS - 28));
    const slantRatio = -(0.2 + storm * 0.12);
    const baseLen = 11 + storm * 14;
    const baseAlpha = 0.14 + storm * 0.22;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 1 + storm * 0.45;
    for (let i = 0; i < activeDrops; i++) {
      const drop = this.rainDrops[i];
      const x = drop.nx * w;
      const y = drop.ny * h;
      const len = baseLen * drop.lenMul;
      const dx = len * slantRatio;
      const dy = len;
      ctx.strokeStyle = `rgba(162, 214, 255, ${(baseAlpha * drop.alphaMul).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + dx, y + dy);
      ctx.stroke();
    }
    ctx.restore();
  }

  private renderSpeedLines(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    if (this.speedLineIntensity <= 0.005) return;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const halfDiag = Math.hypot(cx, cy);
    const motionRate = 1.6 + this.speedMps * 0.09;

    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < this.speedLines.length; i++) {
      const line = this.speedLines[i];
      const progress = (line.phase + this.animTimeSec * motionRate * line.speedMul) % 1;
      const cos = Math.cos(line.angle);
      const sin = Math.sin(line.angle);

      // Keep lines strictly focused along the outer viewport edges
      const outerR = halfDiag * (0.78 + progress * 0.28);
      const len = (28 + this.speedLineIntensity * 58) * line.lengthMul;
      const innerR = Math.max(halfDiag * 0.64, outerR - len);

      const x1 = cx + cos * innerR;
      const y1 = cy + sin * innerR;
      const x2 = cx + cos * outerR;
      const y2 = cy + sin * outerR;

      const edgeFade = Math.sin(progress * Math.PI);
      const alpha = this.speedLineIntensity * (0.28 + 0.5 * edgeFade);
      const grad = ctx.createLinearGradient(x1, y1, x2, y2);
      grad.addColorStop(0, 'rgba(56, 232, 255, 0)');
      grad.addColorStop(0.55, `rgba(56, 232, 255, ${(alpha * 0.65).toFixed(3)})`);
      grad.addColorStop(1, `rgba(120, 245, 255, ${alpha.toFixed(3)})`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = line.width * (0.85 + this.speedLineIntensity * 0.45);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private render(): void {
    const ctx = this.ctx;
    const w = this.canvas.clientWidth || 960;
    const h = this.canvas.clientHeight || 540;

    // Rain-slicked night asphalt backdrop
    ctx.fillStyle = '#0f1422';
    ctx.fillRect(0, 0, w, h);

    // Subtle cyberpunk city grid
    ctx.strokeStyle = 'rgba(110, 140, 195, 0.07)';
    ctx.lineWidth = 1;
    const gridStep = 44;
    for (let x = 0; x < w; x += gridStep) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += gridStep) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Draw road edges (casings & condition strokes; speed badges drawn later above rain/glow)
    for (const edge of this.level.edges) {
      const a = this.nodeMap.get(edge.from);
      const b = this.nodeMap.get(edge.to);
      if (!a || !b) continue;
      const [ax, ay] = this.toScreen(a.x, a.y);
      const [bx, by] = this.toScreen(b.x, b.y);
      const midVis = this.isVisible((a.x + b.x) * 0.5, (a.y + b.y) * 0.5) || this.isVisible(a.x, a.y) || this.isVisible(b.x, b.y);
      const cond = getEffectiveCondition(edge, this.elapsedSec);
      const spec = CONDITION_SPECS[cond];

      // Dark road casing
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#1b2438';
      ctx.lineWidth = spec.widthPx + 6;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();

      // Road condition line (dimmed neutral skeleton outside fog-of-war)
      ctx.strokeStyle = midVis ? spec.color : 'rgba(120, 140, 175, 0.25)';
      ctx.lineWidth = spec.widthPx;
      if (midVis && spec.dashed) {
        ctx.setLineDash([10, 7]);
      }
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Wet-asphalt radial signal reflection halos beneath visible signals
    this.renderSignalHalos(ctx);

    // Highlight next clickable branch choices
    const anchor = this.targetNodeId ?? this.currentNodeId;
    const choices = this.finished ? [] : this.getChoiceNodes(anchor);
    const choiceIds = new Set(choices.map((c) => c.toNodeId));

    // Draw node choice rings & core circles
    for (const node of this.level.nodes) {
      const [nx, ny] = this.toScreen(node.x, node.y);
      const vis = this.isVisible(node.x, node.y);
      const isOrigin = node.id === this.level.originId;
      const isDest = node.id === this.level.destinationId;
      const isChoice = choiceIds.has(node.id);
      const isQueued = this.queuedNextNodeId === node.id;

      // Pulsing target ring for selectable next intersections
      if (isChoice) {
        const pulse = 18 + Math.sin(this.animTimeSec * 7) * 3;
        ctx.strokeStyle = isQueued ? '#ffe066' : 'rgba(56, 232, 255, 0.85)';
        ctx.lineWidth = isQueued ? 3.5 : 2.2;
        ctx.beginPath();
        ctx.arc(nx, ny, pulse, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Node core circle
      ctx.fillStyle = isOrigin ? '#38e8ff' : isDest ? '#ffe066' : vis ? '#24314f' : '#182033';
      ctx.strokeStyle = isOrigin || isDest ? '#ffffff' : 'rgba(200, 220, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(nx, ny, isOrigin || isDest ? 10 : 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Draw fading neon taillight trails before vehicle bodies
    const rival = this.getRivalPositionAt(this.elapsedSec);
    this.renderTrail(ctx, this.rivalTrail, rival.x, rival.y, false);
    this.renderTrail(ctx, this.playerTrail, this.playerX, this.playerY, true);

    // Draw Autonomous Rival Car (AutoCab AI)
    if (this.isVisible(rival.x, rival.y)) {
      const [rx, ry] = this.toScreen(rival.x, rival.y);
      ctx.save();
      ctx.fillStyle = '#c084fc';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(rx, ry, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Draw Player Taxi
    const [px, py] = this.toScreen(this.playerX, this.playerY);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(this.playerAngle);
    // Headlight glow cone
    const coneGrad = ctx.createLinearGradient(0, 0, 48, 0);
    coneGrad.addColorStop(0, 'rgba(255, 224, 102, 0.45)');
    coneGrad.addColorStop(1, 'rgba(255, 224, 102, 0)');
    ctx.fillStyle = coneGrad;
    ctx.beginPath();
    ctx.moveTo(6, -5);
    ctx.lineTo(48, -18);
    ctx.lineTo(48, 18);
    ctx.lineTo(6, 5);
    ctx.closePath();
    ctx.fill();

    // Taxi chassis
    ctx.fillStyle = '#ffd43b';
    ctx.strokeStyle = '#141926';
    ctx.lineWidth = 2;
    ctx.fillRect(-11, -6.5, 22, 13);
    ctx.strokeRect(-11, -6.5, 22, 13);

    // Brightened brake/taillights when coasting or stopped at red
    if (this.coastHeld || this.waitingAtRed) {
      ctx.fillStyle = '#ff3860';
      ctx.fillRect(-12, -5.5, 2.5, 3.2);
      ctx.fillRect(-12, 2.3, 2.5, 3.2);
    }
    ctx.restore();

    // Fog-of-war atmospheric radar ring on Lv.3+
    if (this.level.visibilityRadiusM !== null) {
      const rPx = this.level.visibilityRadiusM * this.scale;
      const fogGrad = ctx.createRadialGradient(px, py, rPx * 0.72, px, py, rPx * 1.12);
      fogGrad.addColorStop(0, 'rgba(10, 14, 24, 0)');
      fogGrad.addColorStop(1, 'rgba(10, 14, 24, 0.78)');
      ctx.fillStyle = fogGrad;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(56, 232, 255, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(px, py, rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Slanted rain streaks & green-wave edge speed lines (below tactical text/badges)
    this.renderRain(ctx, w, h);
    this.renderSpeedLines(ctx, w, h);

    // Crisp tactical readability pass: speed limit badges, signal countdowns, labels, popups
    for (const edge of this.level.edges) {
      const a = this.nodeMap.get(edge.from);
      const b = this.nodeMap.get(edge.to);
      if (!a || !b) continue;
      const midWx = (a.x + b.x) * 0.5;
      const midWy = (a.y + b.y) * 0.5;
      const midVis = this.isVisible(midWx, midWy) || this.isVisible(a.x, a.y) || this.isVisible(b.x, b.y);
      if (!midVis) continue;
      const [ax, ay] = this.toScreen(a.x, a.y);
      const [bx, by] = this.toScreen(b.x, b.y);
      const mx = (ax + bx) * 0.5;
      const my = (ay + by) * 0.5;
      const cond = getEffectiveCondition(edge, this.elapsedSec);
      const spec = CONDITION_SPECS[cond];
      const kmh = Math.round(getEffectiveSpeedLimit(edge, this.elapsedSec) * 3.6);
      const inFogEdge = this.level.visibilityRadiusM !== null && !this.isVisible(midWx, midWy);

      ctx.save();
      if (inFogEdge) ctx.globalAlpha = 0.45;
      ctx.fillStyle = 'rgba(12, 16, 28, 0.88)';
      ctx.fillRect(mx - 22, my - 10, 44, 18);
      ctx.fillStyle = spec.color;
      ctx.font = '600 10px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${kmh}`, mx, my - 1);
      ctx.restore();
    }

    for (const node of this.level.nodes) {
      const [nx, ny] = this.toScreen(node.x, node.y);
      const vis = this.isVisible(node.x, node.y);
      const isOrigin = node.id === this.level.originId;
      const isDest = node.id === this.level.destinationId;

      // Signal countdown arc & numeric countdown seconds
      if (node.signal && vis) {
        const sig = getSignalState(node.signal, this.elapsedSec);
        const totalPhase = sig.isGreen ? node.signal.greenSec : node.signal.redSec;
        const frac = Math.max(0, Math.min(1, sig.phaseRemainingSec / totalPhase));
        ctx.strokeStyle = sig.isGreen ? '#32f59a' : '#ff4d6d';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(nx, ny, 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();

        ctx.fillStyle = sig.isGreen ? '#9dffce' : '#ff9db0';
        ctx.font = '700 10px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${Math.ceil(sig.phaseRemainingSec)}s`, nx, ny - 23);
      }

      if (node.label && (vis || isOrigin || isDest)) {
        ctx.fillStyle = isDest ? '#ffe066' : 'rgba(226, 236, 255, 0.92)';
        ctx.font = '600 11px "Segoe UI", "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(node.label, nx, ny + 22);
      }
    }

    if (this.isVisible(rival.x, rival.y)) {
      const [rx, ry] = this.toScreen(rival.x, rival.y);
      ctx.save();
      ctx.fillStyle = '#e9d5ff';
      ctx.font = '700 10px ui-monospace, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('AI车', rx, ry - 14);
      ctx.restore();
    }

    // Floating feedback popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.age += 0.016;
      if (p.age > 1.4) {
        this.popups.splice(i, 1);
        continue;
      }
      const [sx, sy] = this.toScreen(p.x, p.y);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - p.age / 1.4);
      ctx.fillStyle = p.color;
      ctx.font = '700 13px "Segoe UI", "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(p.text, sx, sy - p.age * 28);
      ctx.restore();
    }
  }

  private loop = (ts: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.max(0, Math.min((ts - this.lastTs) / 1000, 0.05));
    this.lastTs = ts;
    this.updatePhysics(dt);
    this.updateVisualEffects(dt);
    const engineActive = !this.finished && !this.waitingAtRed && (this.targetNodeId !== null || this.speedMps > 0.2);
    this.audio.updateEngine(this.speedMps, engineActive, this.coastHeld);
    this.render();
    this.emitTelemetry();
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.audio.dispose();
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.canvas.removeEventListener('pointerdown', this.handleCanvasClick);
  }
}
