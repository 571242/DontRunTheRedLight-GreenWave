import {
  CONDITION_SPECS,
  VEHICLE_PHYSICS,
  edgeLengthMeters,
  getEffectiveCondition,
  getEffectiveSpeedLimit,
  getNodeMap,
  getOutgoingEdges,
  getSignalState,
  stepSegmentPhysics
} from '../sim/physics';
import { computeAutonomousRivalRun, evaluateLevelBalance } from '../sim/solver';
import type { LevelBalanceReport, LevelSpec, RoadEdge, RoadNode, RouteSimulationResult } from '../sim/types';
import { GameAudio } from './audio';
import { AtmosphereFx } from './fx';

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

export type GameStatusEvent =
  | { type: 'red_stop'; nodeId: string; nodeLabel: string; redStops: number }
  | { type: 'green_wave'; nodeId: string; nodeLabel: string; greenCombo: number }
  | { type: 'coast_start' }
  | { type: 'coast_end' }
  | { type: 'junction'; nodeId: string; nodeLabel: string }
  | { type: 'reset' };

interface FloatingPopup {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
}

export class GreenWaveGame {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private audio = new GameAudio();
  private fx = new AtmosphereFx();
  private level: LevelSpec;
  private nodeMap: Map<string, RoadNode>;
  private rivalRun: RouteSimulationResult;
  private balance: LevelBalanceReport;

  private onTelemetry: (t: LiveTelemetry) => void;
  private onFinish: (summary: FinishSummary) => void;
  private onStatusEvent?: (event: GameStatusEvent) => void;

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
  private segmentStoppedAtRed = false;
  private coastHeld = false;
  private autoCoast = false;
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
  private effScale = 1;
  private effOffsetX = 0;
  private effOffsetY = 0;
  private popups: FloatingPopup[] = [];
  private rafId = 0;
  private lastTs = 0;
  private disposed = false;

  constructor(
    canvas: HTMLCanvasElement,
    level: LevelSpec,
    callbacks: {
      onTelemetry: (t: LiveTelemetry) => void;
      onFinish: (summary: FinishSummary) => void;
      onStatusEvent?: (event: GameStatusEvent) => void;
    }
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.onTelemetry = callbacks.onTelemetry;
    this.onFinish = callbacks.onFinish;
    this.onStatusEvent = callbacks.onStatusEvent;
    this.level = level;
    this.nodeMap = getNodeMap(level);
    this.rivalRun = computeAutonomousRivalRun(level);
    this.balance = evaluateLevelBalance(level);
    this.fx.configureLevel(level);
    this.audio.configureLevel(level.difficulty, level.visibilityRadiusM !== null);

    this.reset();
    this.bindEvents();
    this.handleResize();
    this.lastTs = performance.now();
    this.loop(this.lastTs);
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
    this.fx.configureLevel(level);
    this.audio.configureLevel(level.difficulty, level.visibilityRadiusM !== null);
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
    this.segmentStoppedAtRed = false;
    this.autoCoast = false;
    this.autoQueue = [];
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
    this.popups = [];
    this.fx.reset();
    this.audio.reset();

    // Auto-select first branch toward destination if there is only one outgoing edge
    const outs = this.getChoiceNodes(this.currentNodeId);
    if (outs.length === 1) {
      this.chooseNextNode(outs[0].toNodeId);
    }
    this.onStatusEvent?.({ type: 'reset' });
    this.emitTelemetry();
  }

  public getChoiceNodes(fromNodeId: string): Array<{ edge: RoadEdge; toNodeId: string; node: RoadNode }> {
    const prevNodeId =
      this.targetNodeId && fromNodeId === this.targetNodeId
        ? this.currentNodeId
        : this.playerPath.length >= 2
          ? this.playerPath[this.playerPath.length - 2]
          : null;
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

  /** Programmatically follow the solver's playable optimal route & coasting mode */
  public autoDriveOptimal(): void {
    if (this.balance.optimalPath.length < 2) return;
    this.reset();
    this.autoCoast = this.balance.optimalUseCoast;
    this.autoQueue = this.balance.optimalPath.slice(1);
    const first = this.autoQueue.shift();
    if (first) this.chooseNextNode(first);
  }
  private autoQueue: string[] = [];

  /** Deterministically advance simulation with fixed physics steps (for full-race verification) */
  public advanceSimulation(totalSec: number, stepSec = 0.05): void {
    const steps = Math.max(1, Math.ceil(totalSec / stepSec));
    for (let i = 0; i < steps && !this.finished; i++) {
      this.updatePhysics(stepSec);
    }
    this.render();
    this.emitTelemetry();
  }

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

  public getAccessibleSummary(): string {
    const curNode = this.nodeMap.get(this.currentNodeId);
    const curLabel = curNode?.label ?? this.currentNodeId;
    const targetNode = this.targetNodeId ? this.nodeMap.get(this.targetNodeId) : null;
    const locationText = targetNode
      ? `从${curLabel}驶向${targetNode.label ?? targetNode.id}`
      : `当前路口${curLabel}`;
    const speedKmh = Math.round(this.speedMps * 3.6);
    const progressPct = this.getPlayerProgressPct();

    let nextPart: string;
    if (this.finished) {
      nextPart = this.won ? '已抵达终点，跑赢无人驾驶车' : '已抵达终点，无人驾驶车率先到达';
    } else {
      const anchor = this.targetNodeId ?? this.currentNodeId;
      const choices = this.getChoiceNodes(anchor);
      if (choices.length === 0) {
        nextPart = '无可选后续路口';
      } else {
        const items = choices.map((c) => {
          const name = c.node.label ?? c.toNodeId;
          const vis = this.isVisible(c.node.x, c.node.y);
          if (!vis) {
            return `${name}（迷雾未探测）`;
          }
          if (c.node.signal) {
            const sig = getSignalState(c.node.signal, this.elapsedSec);
            return `${name}（${sig.isGreen ? '绿灯' : '红灯'}剩余${Math.ceil(sig.phaseRemainingSec)}秒）`;
          }
          if (c.toNodeId === this.level.destinationId) {
            return `${name}（终点）`;
          }
          return `${name}（无信号灯）`;
        });
        nextPart = `前方可选路口：${items.join('、')}`;
      }
    }

    return `关卡：${this.level.title}；${locationText}；车速：${speedKmh} km/h；进度：${progressPct}%；${nextPart}。`;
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
    this.segmentStoppedAtRed = false;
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
    this.syncEffectiveTransform();
  }

  private syncEffectiveTransform(): void {
    const zoom = this.fx.getCameraZoom();
    if (zoom === 1) {
      this.effScale = this.scale;
      this.effOffsetX = this.offsetX;
      this.effOffsetY = this.offsetY;
      return;
    }
    const cx = (this.canvas.clientWidth || 960) * 0.5;
    const cy = (this.canvas.clientHeight || 540) * 0.5;
    this.effScale = this.scale * zoom;
    this.effOffsetX = cx + (this.offsetX - cx) * zoom;
    this.effOffsetY = cy + (this.offsetY - cy) * zoom;
  }

  private toScreen = (wx: number, wy: number): [number, number] => {
    return [wx * this.effScale + this.effOffsetX, wy * this.effScale + this.effOffsetY];
  };

  private screenToWorld(sx: number, sy: number): [number, number] {
    return [(sx - this.effOffsetX) / this.effScale, (sy - this.effOffsetY) / this.effScale];
  }

  private handleCanvasClick = (e: PointerEvent): void => {
    this.audio.unlock();
    if (this.finished) return;
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const [wx, wy] = this.screenToWorld(sx, sy);
    const maxWorldHitDist = 46 / Math.max(this.effScale, 0.001);

    const anchor = this.targetNodeId ?? this.currentNodeId;
    const choices = this.getChoiceNodes(anchor);
    let best: { toNodeId: string; dist: number } | null = null;
    for (const c of choices) {
      const dWorld = Math.hypot(wx - c.node.x, wy - c.node.y);
      if (dWorld < maxWorldHitDist && (!best || dWorld < best.dist)) {
        best = { toNodeId: c.toNodeId, dist: dWorld };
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
      if (!this.coastHeld) {
        this.coastHeld = true;
        this.onStatusEvent?.({ type: 'coast_start' });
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
      if (this.coastHeld) {
        this.coastHeld = false;
        this.onStatusEvent?.({ type: 'coast_end' });
      }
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

    if (!this.targetNodeId || !this.activeEdge) {
      if (this.elapsedSec > 0) this.elapsedSec += dt;
      this.speedMps = Math.max(0, this.speedMps - VEHICLE_PHYSICS.comfortDecelMps2 * dt);
      return;
    }

    const fromNode = this.nodeMap.get(this.currentNodeId)!;
    const toNode = this.nodeMap.get(this.targetNodeId)!;

    const segState = {
      t: this.elapsedSec,
      pos: this.edgeDistM,
      speed: this.speedMps,
      waitingAtRed: this.waitingAtRed,
      launchDelayRemaining: this.launchDelayRemaining,
      stopPenaltySec: this.stopPenaltySec,
      stoppedAtRed: this.segmentStoppedAtRed
    };

    const ev = stepSegmentPhysics(segState, this.activeEdge, toNode, this.edgeTotalM, dt, {
      speedFactor: 1.0,
      coastHeld: this.coastHeld || this.autoCoast
    });

    this.elapsedSec = segState.t;
    this.edgeDistM = segState.pos;
    this.speedMps = segState.speed;
    this.waitingAtRed = segState.waitingAtRed;
    this.launchDelayRemaining = segState.launchDelayRemaining;
    this.stopPenaltySec = segState.stopPenaltySec;
    this.segmentStoppedAtRed = segState.stoppedAtRed;

    const ratio = Math.min(1, this.edgeDistM / this.edgeTotalM);
    this.playerX = fromNode.x + (toNode.x - fromNode.x) * ratio;
    this.playerY = fromNode.y + (toNode.y - fromNode.y) * ratio;

    if (ev.justStoppedAtRed) {
      this.redStops++;
      this.greenCombo = 0;
      this.audio.playRedStop();
      this.addPopup(toNode.x, toNode.y - 18, '红灯刹停！启动损耗', '#ff4d6d');
      this.onStatusEvent?.({
        type: 'red_stop',
        nodeId: toNode.id,
        nodeLabel: toNode.label ?? toNode.id,
        redStops: this.redStops
      });
    }

    // Arrived at junction!
    if (ev.arrived) {
      this.currentNodeId = this.targetNodeId;
      this.playerPath.push(this.currentNodeId);
      this.playerX = toNode.x;
      this.playerY = toNode.y;

      if (ev.greenWave) {
        this.greenCombo++;
        this.totalGreenWaves++;
        this.audio.playGreenWave(this.greenCombo);
        this.addPopup(toNode.x, toNode.y - 18, `绿波连过 ×${this.greenCombo}`, '#38e8ff');
        this.onStatusEvent?.({
          type: 'green_wave',
          nodeId: toNode.id,
          nodeLabel: toNode.label ?? toNode.id,
          greenCombo: this.greenCombo
        });
      }

      this.targetNodeId = null;
      this.activeEdge = null;
      this.onStatusEvent?.({
        type: 'junction',
        nodeId: toNode.id,
        nodeLabel: toNode.label ?? toNode.id
      });

      if (this.currentNodeId === this.level.destinationId) {
        this.finished = true;
        this.won = this.elapsedSec <= this.rivalRun.totalTimeSec;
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

  private getPlayerProgressPct(): number {
    if (this.finished) return 100;
    const dest = this.nodeMap.get(this.level.destinationId)!;
    const origin = this.nodeMap.get(this.level.originId)!;
    const fullDist = Math.max(1, edgeLengthMeters(origin, dest));
    const remDist = edgeLengthMeters({ id: 'p', x: this.playerX, y: this.playerY }, dest);
    return Math.max(0, Math.min(99, Math.round((1 - remDist / fullDist) * 100)));
  }

  private emitTelemetry(): void {
    const playerProgressPct = this.getPlayerProgressPct();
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

  private render(): void {
    const ctx = this.ctx;
    const w = this.canvas.clientWidth || 960;
    const h = this.canvas.clientHeight || 540;
    this.syncEffectiveTransform();
    const checkVisible = (wx: number, wy: number): boolean => this.isVisible(wx, wy);

    // 1. Rain-slicked night backdrop, subtle grid, and parallax city blocks
    this.fx.drawBackdropAndCity(ctx, w, h, this.toScreen, this.effScale);

    // 2. Wet-asphalt signal reflections & expanding circular raindrop splashes
    this.fx.drawWetSurfaceAndSplashes(ctx, this.level.nodes, this.elapsedSec, this.toScreen, checkVisible);

    // 3. Rotating fog-of-war radar sweep beam (drawn beneath roads & signal badges for readability)
    const [px, py] = this.toScreen(this.playerX, this.playerY);
    if (this.level.visibilityRadiusM !== null) {
      const rPx = this.level.visibilityRadiusM * this.effScale;
      this.fx.drawRadarSweep(ctx, px, py, rPx);
    }

    // 4. Draw road edges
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

      // Speed limit tag inside visibility
      if (midVis) {
        const mx = (ax + bx) * 0.5;
        const my = (ay + by) * 0.5;
        const kmh = Math.round(getEffectiveSpeedLimit(edge, this.elapsedSec) * 3.6);
        ctx.fillStyle = 'rgba(12, 16, 28, 0.85)';
        ctx.fillRect(mx - 22, my - 10, 44, 18);
        ctx.fillStyle = spec.color;
        ctx.font = '600 10px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${kmh}`, mx, my - 1);
      }
      ctx.restore();
    }

    // 5. Glowing vehicle taillight ribbons above asphalt, below nodes & vehicles
    this.fx.drawTaillightTrails(ctx, this.toScreen, checkVisible);

    // Highlight next clickable branch choices
    const anchor = this.targetNodeId ?? this.currentNodeId;
    const choices = this.finished ? [] : this.getChoiceNodes(anchor);
    const choiceIds = new Set(choices.map((c) => c.toNodeId));

    // 6. Draw nodes & live signal phase countdown rings
    for (const node of this.level.nodes) {
      const [nx, ny] = this.toScreen(node.x, node.y);
      const vis = this.isVisible(node.x, node.y);
      const isOrigin = node.id === this.level.originId;
      const isDest = node.id === this.level.destinationId;
      const isChoice = choiceIds.has(node.id);
      const isQueued = this.queuedNextNodeId === node.id;

      // Pulsing target ring for selectable next intersections
      if (isChoice) {
        const pulse = 18 + Math.sin(this.elapsedSec * 7) * 3;
        ctx.strokeStyle = isQueued ? '#ffe066' : 'rgba(56, 232, 255, 0.85)';
        ctx.lineWidth = isQueued ? 3.5 : 2.2;
        ctx.beginPath();
        ctx.arc(nx, ny, pulse, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Signal countdown arc
      if (node.signal && vis) {
        const sig = getSignalState(node.signal, this.elapsedSec);
        const totalPhase = sig.isGreen ? node.signal.greenSec : node.signal.redSec;
        const frac = Math.max(0, Math.min(1, sig.phaseRemainingSec / totalPhase));
        ctx.strokeStyle = sig.isGreen ? '#32f59a' : '#ff4d6d';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(nx, ny, 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();

        // Numeric countdown seconds
        ctx.fillStyle = sig.isGreen ? '#9dffce' : '#ff9db0';
        ctx.font = '700 10px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${Math.ceil(sig.phaseRemainingSec)}s`, nx, ny - 23);
      }

      // Node core circle
      ctx.fillStyle = isOrigin ? '#38e8ff' : isDest ? '#ffe066' : vis ? '#24314f' : '#182033';
      ctx.strokeStyle = isOrigin || isDest ? '#ffffff' : 'rgba(200, 220, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(nx, ny, isOrigin || isDest ? 10 : 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (node.label && (vis || isOrigin || isDest)) {
        ctx.fillStyle = isDest ? '#ffe066' : 'rgba(226, 236, 255, 0.88)';
        ctx.font = '600 11px "Segoe UI", "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(node.label, nx, ny + 22);
      }
    }

    // 7. Draw Autonomous Rival Car (AutoCab AI)
    const rival = this.getRivalPositionAt(this.elapsedSec);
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
      ctx.fillStyle = '#e9d5ff';
      ctx.font = '700 10px ui-monospace, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('AI车', rx, ry - 14);
      ctx.restore();
    }

    // Draw Player Taxi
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
    ctx.restore();

    // 8. Fog-of-war atmospheric outer darkness vignette & perimeter ring on Lv.3+
    if (this.level.visibilityRadiusM !== null) {
      const rPx = this.level.visibilityRadiusM * this.effScale;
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

    // 9. Foreground slanted rain streaks & combo radial speed lines
    this.fx.drawForegroundAtmosphere(ctx, w, h, px, py);

    // 10. Floating feedback popups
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

    const w = this.canvas.clientWidth || 960;
    const h = this.canvas.clientHeight || 540;
    const rival = this.getRivalPositionAt(this.elapsedSec);
    this.fx.update({
      dt,
      width: w,
      height: h,
      playerX: this.playerX,
      playerY: this.playerY,
      playerAngle: this.playerAngle,
      speedMps: this.speedMps,
      rivalX: rival.x,
      rivalY: rival.y,
      rivalVisible: this.isVisible(rival.x, rival.y),
      greenCombo: this.greenCombo,
      coasting: this.coastHeld,
      finished: this.finished,
      elapsedSec: this.elapsedSec
    });

    this.audio.updateDrivingState({
      speedMps: this.speedMps,
      maxSpeedMps: CONDITION_SPECS.express.defaultSpeedMps,
      coasting: this.coastHeld,
      greenCombo: this.greenCombo,
      active: Boolean(this.targetNodeId || this.elapsedSec > 0),
      finished: this.finished
    });

    this.render();
    this.emitTelemetry();
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.canvas.removeEventListener('pointerdown', this.handleCanvasClick);
    this.fx.dispose();
    this.audio.dispose();
  }
}
