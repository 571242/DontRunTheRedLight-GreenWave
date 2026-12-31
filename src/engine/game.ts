import {
  CONDITION_SPECS,
  VEHICLE_PHYSICS,
  edgeLengthMeters,
  getEffectiveCondition,
  getEffectiveSpeedLimit,
  getNodeMap,
  getOutgoingEdges,
  getSignalState,
  isEdgeDynamicallyJammed,
  stepSegmentPhysics
} from '../sim/physics';
import { computeAutonomousRivalRun, evaluateLevelBalance, getRivalArchetype, getRivalArchetypeMeta } from '../sim/solver';
import type { LevelBalanceReport, LevelSpec, RivalArchetype, RoadEdge, RoadNode, RouteSimulationResult } from '../sim/types';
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
  levelId: string;
  rivalArchetype: RivalArchetype;
  won: boolean;
  playerTimeSec: number;
  autoTimeSec: number;
  optimalTimeSec: number;
  naiveTimeSec: number;
  redStops: number;
  greenWaves: number;
  stopPenaltySec: number;
  playerPath: string[];
  autoPath: string[];
  optimalPath: string[];
  isDemoRun: boolean;
}

export type CameraMode = 'follow' | 'overview';

export type GameStatusEvent =
  | { type: 'red_stop'; nodeId: string; nodeLabel: string; redStops: number }
  | { type: 'green_wave'; nodeId: string; nodeLabel: string; greenCombo: number }
  | { type: 'coast_start' }
  | { type: 'coast_end' }
  | { type: 'camera_mode'; mode: CameraMode }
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
  private hoveredNodeId: string | null = null;
  private launchDelayRemaining = 0;
  private waitingAtRed = false;
  private segmentStoppedAtRed = false;
  private coastHeld = false;
  private autoCoast = false;
  private isAutoDriveRun = false;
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

  // Coordinate transform (world meters -> canvas CSS px) & follow-camera state
  private mapMinX = 0;
  private mapMaxX = 100;
  private mapMinY = 0;
  private mapMaxY = 100;
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;
  private followScale = 1;
  private cameraMode: CameraMode = 'overview';
  private cameraBlend = 0;
  private followCenterX = 0;
  private followCenterY = 0;
  private lookAheadX = 0;
  private lookAheadY = 0;
  private effScale = 1;
  private effOffsetX = 0;
  private effOffsetY = 0;
  private popups: FloatingPopup[] = [];
  private animTimeSec = 0;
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
    this.cameraMode = this.defaultCameraModeForLevel(level);
    this.cameraBlend = this.cameraMode === 'follow' ? 1 : 0;

    this.reset();
    this.bindEvents();
    this.handleResize();
    this.lastTs = performance.now();
    this.loop(this.lastTs);
  }

  private defaultCameraModeForLevel(level: LevelSpec): CameraMode {
    return level.visibilityRadiusM !== null || level.nodes.length > 12 ? 'follow' : 'overview';
  }

  public getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  public setCameraMode(mode: CameraMode, announce = true): void {
    if (this.cameraMode === mode) return;
    this.cameraMode = mode;
    if (announce) {
      this.onStatusEvent?.({ type: 'camera_mode', mode });
    }
  }

  public toggleCameraMode(): CameraMode {
    const next: CameraMode = this.cameraMode === 'follow' ? 'overview' : 'follow';
    this.setCameraMode(next, true);
    return next;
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
    this.cameraMode = this.defaultCameraModeForLevel(level);
    this.cameraBlend = this.cameraMode === 'follow' ? 1 : 0;
    this.reset();
    this.computeTransform();
    this.snapFollowCameraToPlayer();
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
    this.hoveredNodeId = null;
    this.launchDelayRemaining = 0;
    this.waitingAtRed = false;
    this.segmentStoppedAtRed = false;
    this.coastHeld = false;
    this.autoCoast = false;
    this.isAutoDriveRun = false;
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
    this.lookAheadX = 0;
    this.lookAheadY = 0;
    this.popups = [];
    this.fx.reset();
    this.audio.reset();

    // Auto-select first branch toward destination if there is only one outgoing edge
    const outs = this.getChoiceNodes(this.currentNodeId);
    if (outs.length === 1) {
      this.chooseNextNode(outs[0].toNodeId);
    }
    this.snapFollowCameraToPlayer();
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
    const result = forwardOnly.length > 0 ? forwardOnly : all;
    const anchor = this.nodeMap.get(fromNodeId);
    if (!anchor) return result;
    return [...result].sort((a, b) => {
      const angleA =
        (Math.atan2(a.node.y - anchor.y, a.node.x - anchor.x) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
      const angleB =
        (Math.atan2(b.node.y - anchor.y, b.node.x - anchor.x) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
      if (angleA !== angleB) return angleA - angleB;
      return a.toNodeId.localeCompare(b.toNodeId);
    });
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
    this.isAutoDriveRun = true;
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
      this.updateCamera(stepSec);
    }
    this.render();
    this.emitTelemetry();
  }

  public getSnapshot(): Record<string, unknown> {
    return {
      levelId: this.level.id,
      rivalArchetype: getRivalArchetype(this.level),
      elapsedSec: Number(this.elapsedSec.toFixed(2)),
      speedMps: Number(this.speedMps.toFixed(2)),
      currentNodeId: this.currentNodeId,
      targetNodeId: this.targetNodeId,
      queuedNextNodeId: this.queuedNextNodeId,
      coasting: this.coastHeld,
      cameraMode: this.cameraMode,
      cameraBlend: Number(this.cameraBlend.toFixed(3)),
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

    const rivalMeta = getRivalArchetypeMeta(this.level);
    return `关卡：${this.level.title}；无人车策略：${rivalMeta.label}；${locationText}；车速：${speedKmh} km/h；进度：${progressPct}%；${nextPart}。`;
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
    this.canvas.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.canvas.addEventListener('blur', this.handleBlur);
    window.addEventListener('blur', this.handleBlur);
    this.canvas.addEventListener('pointerdown', this.handleCanvasClick);
    this.canvas.addEventListener('pointermove', this.handleCanvasMove);
    this.canvas.addEventListener('pointerleave', this.handleCanvasLeave);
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
    this.snapFollowCameraToPlayer();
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
    this.mapMinX = minX;
    this.mapMaxX = maxX;
    this.mapMinY = minY;
    this.mapMaxY = maxY;

    const padX = 76;
    const padY = 86;
    const spanX = Math.max(maxX - minX, 100);
    const spanY = Math.max(maxY - minY, 100);
    this.scale = Math.min((w - padX * 2) / spanX, (h - padY * 2) / spanY);
    this.offsetX = (w - spanX * this.scale) * 0.5 - minX * this.scale;
    this.offsetY = (h - spanY * this.scale) * 0.5 - minY * this.scale;

    // Compute follow-camera zoom so the radar circle fills a comfortable share of the viewport
    const usableViewport = Math.min(Math.max(280, w - 100), Math.max(260, h - 80));
    if (this.level.visibilityRadiusM !== null) {
      const radarScale = (usableViewport * 0.74) / Math.max(this.level.visibilityRadiusM * 2, 80);
      const minFollow = this.scale * 1.38;
      const maxFollow = Math.max(this.scale * 2.6, 2.35);
      this.followScale = Math.max(minFollow, Math.min(maxFollow, radarScale));
    } else {
      const targetScale = this.scale * (this.level.nodes.length > 12 ? 1.65 : 1.45);
      this.followScale = Math.max(this.scale * 1.3, Math.min(Math.max(this.scale * 2.3, 1.9), targetScale));
    }

    this.syncEffectiveTransform();
  }

  private clampFollowCenter(cx: number, cy: number): [number, number] {
    const w = this.canvas.clientWidth || 960;
    const h = this.canvas.clientHeight || 540;
    const s = Math.max(this.followScale, 0.001);
    const halfW = (w * 0.5) / s;
    const halfH = (h * 0.5) / s;
    const padX = Math.max(55, 76 / s);
    const padTop = Math.max(70, 108 / s);
    const padBottom = Math.max(55, 80 / s);

    const minCx = this.mapMinX - padX + halfW;
    const maxCx = this.mapMaxX + padX - halfW;
    const clampedX = minCx <= maxCx ? Math.max(minCx, Math.min(maxCx, cx)) : (this.mapMinX + this.mapMaxX) * 0.5;

    const minCy = this.mapMinY - padTop + halfH;
    const maxCy = this.mapMaxY + padBottom - halfH;
    const clampedY = minCy <= maxCy ? Math.max(minCy, Math.min(maxCy, cy)) : (this.mapMinY + this.mapMaxY) * 0.5;

    return [clampedX, clampedY];
  }

  private snapFollowCameraToPlayer(): void {
    const [cx, cy] = this.clampFollowCenter(this.playerX + this.lookAheadX, this.playerY + this.lookAheadY);
    this.followCenterX = cx;
    this.followCenterY = cy;
    this.syncEffectiveTransform();
  }

  private updateCamera(dt: number): void {
    const targetBlend = this.cameraMode === 'follow' ? 1 : 0;
    if (this.cameraBlend !== targetBlend) {
      const blendAlpha = 1 - Math.exp(-8.0 * dt);
      this.cameraBlend += (targetBlend - this.cameraBlend) * blendAlpha;
      if (Math.abs(targetBlend - this.cameraBlend) < 0.002) {
        this.cameraBlend = targetBlend;
      }
    }

    const maxLookM = this.level.visibilityRadiusM !== null ? this.level.visibilityRadiusM * 0.35 : 65;
    const lookDistM = this.speedMps > 0.5 ? Math.min(this.speedMps * 2.2, maxLookM) : 0;
    const targetLookX = Math.cos(this.playerAngle) * lookDistM;
    const targetLookY = Math.sin(this.playerAngle) * lookDistM;
    const lookAlpha = 1 - Math.exp(-3.5 * dt);
    this.lookAheadX += (targetLookX - this.lookAheadX) * lookAlpha;
    this.lookAheadY += (targetLookY - this.lookAheadY) * lookAlpha;

    const [clampedX, clampedY] = this.clampFollowCenter(this.playerX + this.lookAheadX, this.playerY + this.lookAheadY);
    const centerAlpha = 1 - Math.exp(-6.5 * dt);
    this.followCenterX += (clampedX - this.followCenterX) * centerAlpha;
    this.followCenterY += (clampedY - this.followCenterY) * centerAlpha;

    this.syncEffectiveTransform();
  }

  private syncEffectiveTransform(): void {
    const w = this.canvas.clientWidth || 960;
    const h = this.canvas.clientHeight || 540;
    const ovScale = Math.max(this.scale, 0.001);
    const ovCenterX = (w * 0.5 - this.offsetX) / ovScale;
    const ovCenterY = (h * 0.5 - this.offsetY) / ovScale;

    const b = this.cameraBlend;
    const baseScale = ovScale + (this.followScale - ovScale) * b;
    const baseCenterX = ovCenterX + (this.followCenterX - ovCenterX) * b;
    const baseCenterY = ovCenterY + (this.followCenterY - ovCenterY) * b;

    const zoom = this.fx.getCameraZoom();
    this.effScale = baseScale * zoom;
    this.effOffsetX = w * 0.5 - baseCenterX * this.effScale;
    this.effOffsetY = h * 0.5 - baseCenterY * this.effScale;
  }

  private toScreen = (wx: number, wy: number): [number, number] => {
    return [wx * this.effScale + this.effOffsetX, wy * this.effScale + this.effOffsetY];
  };

  private screenToWorld(sx: number, sy: number): [number, number] {
    return [(sx - this.effOffsetX) / this.effScale, (sy - this.effOffsetY) / this.effScale];
  }

  private findChoiceNodeAtScreen(sx: number, sy: number): string | null {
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
    return best ? best.toNodeId : null;
  }

  private handleCanvasClick = (e: PointerEvent): void => {
    this.canvas.focus({ preventScroll: true });
    this.audio.unlock();
    if (this.finished) return;
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const bestId = this.findChoiceNodeAtScreen(sx, sy);
    if (bestId) {
      this.autoQueue = [];
      this.chooseNextNode(bestId);
    }
  };

  private handleCanvasMove = (e: PointerEvent): void => {
    if (this.finished) {
      this.hoveredNodeId = null;
      this.canvas.style.cursor = 'default';
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    this.hoveredNodeId = this.findChoiceNodeAtScreen(sx, sy);
    this.canvas.style.cursor = this.hoveredNodeId ? 'pointer' : 'default';
  };

  private handleCanvasLeave = (): void => {
    this.hoveredNodeId = null;
    this.canvas.style.cursor = 'default';
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || this.finished) return;
    this.audio.unlock();
    if (e.code === 'Space') {
      e.preventDefault();
      if (!this.coastHeld) {
        this.coastHeld = true;
        this.onStatusEvent?.({ type: 'coast_start' });
        this.emitTelemetry();
      }
      return;
    }
    if (e.code === 'KeyR') {
      e.preventDefault();
      this.autoQueue = [];
      this.reset();
      return;
    }
    if (e.code === 'KeyC') {
      e.preventDefault();
      this.toggleCameraMode();
      return;
    }

    // Deterministic numeric branch selection (Digit1-Digit9)
    if (e.code.startsWith('Digit') && e.code.length === 6) {
      const idx = Number(e.code[5]) - 1;
      if (idx >= 0 && idx < 9) {
        const anchorId = this.targetNodeId ?? this.currentNodeId;
        const choices = this.getChoiceNodes(anchorId);
        if (idx < choices.length) {
          e.preventDefault();
          this.autoQueue = [];
          this.chooseNextNode(choices[idx].toNodeId);
        }
        return;
      }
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
        this.emitTelemetry();
      }
    }
  };

  private handleBlur = (): void => {
    if (this.coastHeld) {
      this.coastHeld = false;
      this.emitTelemetry();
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
        this.coastHeld = false;
        this.won = this.elapsedSec <= this.rivalRun.totalTimeSec;
        this.audio.silenceContinuous();
        this.audio.playFinish(this.won);
        this.onFinish({
          levelId: this.level.id,
          rivalArchetype: getRivalArchetype(this.level),
          won: this.won,
          playerTimeSec: Number(this.elapsedSec.toFixed(2)),
          autoTimeSec: this.rivalRun.totalTimeSec,
          optimalTimeSec: this.balance.tOpt,
          naiveTimeSec: this.balance.tNaive,
          redStops: this.redStops,
          greenWaves: this.totalGreenWaves,
          stopPenaltySec: Number(this.stopPenaltySec.toFixed(1)),
          playerPath: [...this.playerPath],
          autoPath: [...this.rivalRun.nodeIds],
          optimalPath: [...this.balance.optimalPath],
          isDemoRun: this.isAutoDriveRun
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

  private estimateLegTravelTimeSec(
    distM: number,
    startSpeedMps: number,
    targetSpeedMps: number
  ): { timeSec: number; endSpeedMps: number } {
    if (distM <= 0) {
      return { timeSec: 0, endSpeedMps: startSpeedMps };
    }
    const safeTarget = Math.max(targetSpeedMps, 0.5);
    if (startSpeedMps < safeTarget) {
      const a = VEHICLE_PHYSICS.maxAccelMps2;
      const tAcc = (safeTarget - startSpeedMps) / a;
      const dAcc = startSpeedMps * tAcc + 0.5 * a * tAcc * tAcc;
      if (distM <= dAcc) {
        const endSpeed = Math.sqrt(startSpeedMps * startSpeedMps + 2 * a * distM);
        return { timeSec: (endSpeed - startSpeedMps) / a, endSpeedMps: endSpeed };
      }
      return { timeSec: tAcc + (distM - dAcc) / safeTarget, endSpeedMps: safeTarget };
    }
    if (startSpeedMps > safeTarget) {
      const d = VEHICLE_PHYSICS.coastDecelMps2;
      const tDec = (startSpeedMps - safeTarget) / d;
      const dDec = startSpeedMps * tDec - 0.5 * d * tDec * tDec;
      if (distM <= dDec) {
        const endSpeed = Math.sqrt(Math.max(0, startSpeedMps * startSpeedMps - 2 * d * distM));
        return { timeSec: (startSpeedMps - endSpeed) / d, endSpeedMps: endSpeed };
      }
      return { timeSec: tDec + (distM - dDec) / safeTarget, endSpeedMps: safeTarget };
    }
    return { timeSec: distM / safeTarget, endSpeedMps: safeTarget };
  }

  private estimateChoiceEtaSec(choice: { edge: RoadEdge; toNodeId: string; node: RoadNode }): number {
    const coasting = this.coastHeld || this.autoCoast;
    let departAnchorTime = this.elapsedSec;
    let departAnchorSpeed = this.speedMps;

    const anchorId = this.targetNodeId ?? this.currentNodeId;
    const anchorNode = this.nodeMap.get(anchorId);
    if (!anchorNode) return Infinity;

    if (this.targetNodeId && this.activeEdge) {
      let waitSec = this.launchDelayRemaining;
      let startSpeed = this.launchDelayRemaining > 0 ? 0 : this.speedMps;

      if (this.waitingAtRed && anchorNode.signal) {
        const sigNow = getSignalState(anchorNode.signal, this.elapsedSec);
        waitSec += (sigNow.isGreen ? 0 : sigNow.timeUntilGreenSec) + VEHICLE_PHYSICS.stopLaunchDelaySec;
        startSpeed = 0;
      }

      const remCurM = Math.max(0, this.edgeTotalM - this.edgeDistM);
      const curLimit = getEffectiveSpeedLimit(this.activeEdge, this.elapsedSec + waitSec);
      const curTarget = coasting ? Math.max(VEHICLE_PHYSICS.minCruiseSpeedMps, curLimit * 0.45) : curLimit;
      const leg1 = this.estimateLegTravelTimeSec(remCurM, startSpeed, curTarget);

      departAnchorTime = this.elapsedSec + waitSec + leg1.timeSec;
      departAnchorSpeed = leg1.endSpeedMps;

      if (!this.waitingAtRed && anchorNode.signal) {
        const sigAtAnchor = getSignalState(anchorNode.signal, departAnchorTime);
        if (!sigAtAnchor.isGreen) {
          departAnchorTime += sigAtAnchor.timeUntilGreenSec + VEHICLE_PHYSICS.stopLaunchDelaySec;
          departAnchorSpeed = 0;
        }
      }
    }

    const hopDistM = edgeLengthMeters(anchorNode, choice.node);
    const hopLimit = getEffectiveSpeedLimit(choice.edge, departAnchorTime);
    const hopTarget = coasting ? Math.max(VEHICLE_PHYSICS.minCruiseSpeedMps, hopLimit * 0.45) : hopLimit;
    const leg2 = this.estimateLegTravelTimeSec(hopDistM, departAnchorSpeed, hopTarget);

    return departAnchorTime - this.elapsedSec + leg2.timeSec;
  }

  private getDynamicJamCountdown(
    edge: RoadEdge,
    timeSec: number
  ): { jammed: boolean; remainingSec: number } | null {
    if (!edge.dynamicJam) return null;
    const { periodSec, jamDurationSec, offsetSec } = edge.dynamicJam;
    const phase = ((timeSec + offsetSec) % periodSec + periodSec) % periodSec;
    const jammed = isEdgeDynamicallyJammed(edge, timeSec);
    const remainingSec = jammed ? Math.max(0, jamDurationSec - phase) : Math.max(0, periodSec - phase);
    return { jammed, remainingSec };
  }

  private drawRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    const radius = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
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
    const fogRadiusPx = this.level.visibilityRadiusM !== null ? this.level.visibilityRadiusM * this.effScale : null;
    if (fogRadiusPx !== null) {
      this.fx.drawRadarSweep(ctx, px, py, fogRadiusPx);
    }

    // Collect screen-space edge geometry once for Pass 4 and Pass 8
    const renderedEdges: Array<{
      edge: RoadEdge;
      a: RoadNode;
      b: RoadNode;
      ax: number;
      ay: number;
      bx: number;
      by: number;
      spec: (typeof CONDITION_SPECS)[keyof typeof CONDITION_SPECS];
    }> = [];
    for (const edge of this.level.edges) {
      const a = this.nodeMap.get(edge.from);
      const b = this.nodeMap.get(edge.to);
      if (!a || !b) continue;
      const [ax, ay] = this.toScreen(a.x, a.y);
      const [bx, by] = this.toScreen(b.x, b.y);
      const cond = getEffectiveCondition(edge, this.elapsedSec);
      const spec = CONDITION_SPECS[cond];
      renderedEdges.push({ edge, a, b, ax, ay, bx, by, spec });
    }

    const drawFullEdgeDetail = (item: (typeof renderedEdges)[number]) => {
      const { edge, ax, ay, bx, by, spec } = item;
      ctx.save();
      // Full road casing
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#1b2438';
      ctx.lineWidth = spec.widthPx + 6;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();

      // Road condition stroke
      ctx.strokeStyle = spec.color;
      ctx.lineWidth = spec.widthPx;
      ctx.lineCap = spec.dashPattern.length > 0 ? 'butt' : 'round';
      ctx.setLineDash(spec.dashPattern);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.setLineDash([]);

      if (spec.centerLine) {
        ctx.strokeStyle = '#e6fcff';
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }

      // One-way directional chevrons
      if (edge.bidirectional === false) {
        const segLen = Math.hypot(bx - ax, by - ay);
        if (segLen >= 52) {
          const angle = Math.atan2(by - ay, bx - ax);
          const fracs = segLen >= 92 ? [0.27, 0.73] : [0.3];
          ctx.strokeStyle = 'rgba(238, 244, 255, 0.85)';
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          for (const t of fracs) {
            const cx = ax + (bx - ax) * t;
            const cy = ay + (by - ay) * t;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(angle);
            ctx.beginPath();
            ctx.moveTo(-4.5, -4);
            ctx.lineTo(3, 0);
            ctx.lineTo(-4.5, 4);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
      ctx.restore();
    };

    // 4. Draw road edges: strict circular radar clipping on fog levels, full render on clear levels
    if (fogRadiusPx === null) {
      for (const item of renderedEdges) {
        drawFullEdgeDetail(item);
      }
    } else {
      // 4a. Neutral uniform road casings + dotted skeletons outside radar (no road-type width/color leaks)
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#1b2438';
      ctx.lineWidth = 13;
      for (const item of renderedEdges) {
        ctx.beginPath();
        ctx.moveTo(item.ax, item.ay);
        ctx.lineTo(item.bx, item.by);
        ctx.stroke();
      }
      ctx.strokeStyle = '#7284a8';
      ctx.lineWidth = 4;
      ctx.setLineDash([2, 6]);
      for (const item of renderedEdges) {
        ctx.beginPath();
        ctx.moveTo(item.ax, item.ay);
        ctx.lineTo(item.bx, item.by);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();

      // 4b. Full condition strokes, express centerlines & one-way chevrons strictly inside radar circle
      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, fogRadiusPx, 0, Math.PI * 2);
      ctx.clip();
      for (const item of renderedEdges) {
        drawFullEdgeDetail(item);
      }
      ctx.restore();
    }

    // 5. Glowing vehicle taillight ribbons above asphalt, below nodes & vehicles
    this.fx.drawTaillightTrails(ctx, this.toScreen, checkVisible);

    // Highlight next clickable branch choices
    const anchor = this.targetNodeId ?? this.currentNodeId;
    const anchorNode = this.nodeMap.get(anchor);
    const choices = this.finished ? [] : this.getChoiceNodes(anchor);
    const choiceIndexMap = new Map<string, number>();
    choices.forEach((c, idx) => choiceIndexMap.set(c.toNodeId, idx + 1));

    // Single-hop preview segment highlights for queued / hovered choice nodes (only when visible)
    const previewChoices: Array<{
      choice: { edge: RoadEdge; toNodeId: string; node: RoadNode };
      etaSec: number;
      inHorizon: boolean;
      predictedGreen: boolean | null;
    }> = [];
    if (anchorNode && choices.length > 0) {
      const seenPreviewIds = new Set<string>();
      const candidateIds = [this.queuedNextNodeId, this.hoveredNodeId];
      for (const cid of candidateIds) {
        if (!cid || seenPreviewIds.has(cid)) continue;
        const match = choices.find((c) => c.toNodeId === cid);
        if (!match) continue;
        if (!this.isVisible(match.node.x, match.node.y)) continue;
        seenPreviewIds.add(cid);

        const etaSec = this.estimateChoiceEtaSec(match);
        const inHorizon = etaSec <= this.level.predictHorizonSec;
        let predictedGreen: boolean | null = null;
        if (inHorizon && match.node.signal) {
          predictedGreen = getSignalState(match.node.signal, this.elapsedSec + etaSec).isGreen;
        }
        previewChoices.push({ choice: match, etaSec, inHorizon, predictedGreen });

        const [ax, ay] = this.toScreen(anchorNode.x, anchorNode.y);
        const [bx, by] = this.toScreen(match.node.x, match.node.y);
        ctx.save();
        ctx.strokeStyle =
          predictedGreen === true
            ? 'rgba(50, 245, 154, 0.88)'
            : predictedGreen === false
              ? 'rgba(255, 77, 109, 0.88)'
              : inHorizon
                ? 'rgba(255, 224, 102, 0.82)'
                : 'rgba(147, 164, 200, 0.6)';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    // 6. Draw node core circles & visible signal glyphs (choice rings & 1-9 badges drawn post-fog in Pass 10)
    for (const node of this.level.nodes) {
      const [nx, ny] = this.toScreen(node.x, node.y);
      const vis = this.isVisible(node.x, node.y);
      const isOrigin = node.id === this.level.originId;
      const isDest = node.id === this.level.destinationId;

      // Node core circle
      ctx.fillStyle = isOrigin ? '#38e8ff' : isDest ? '#ffe066' : vis ? '#24314f' : '#182033';
      ctx.strokeStyle = isOrigin || isDest ? '#ffffff' : 'rgba(200, 220, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(nx, ny, isOrigin || isDest ? 10 : 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Non-color signal glyph inside node core: center dot for green, horizontal stop bar for red
      const sig = node.signal && vis ? getSignalState(node.signal, this.elapsedSec) : null;
      if (sig) {
        ctx.save();
        if (sig.isGreen) {
          ctx.fillStyle = '#9dffce';
          ctx.beginPath();
          ctx.arc(nx, ny, 2.7, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.strokeStyle = '#ff9db0';
          ctx.lineWidth = 2.4;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(nx - 4.5, ny);
          ctx.lineTo(nx + 4.5, ny);
          ctx.stroke();
        }
        ctx.restore();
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
      ctx.restore();
    }

    // Draw Player Taxi
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(this.playerAngle);

    // Coasting deceleration halo & tail-brake glow when Space is held
    if (this.coastHeld) {
      const haloR = 20 + Math.sin(this.elapsedSec * 12) * 2;
      const haloGrad = ctx.createRadialGradient(0, 0, 8, 0, 0, haloR + 6);
      haloGrad.addColorStop(0, 'rgba(56, 232, 255, 0.28)');
      haloGrad.addColorStop(1, 'rgba(56, 232, 255, 0)');
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(0, 0, haloR + 6, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(56, 232, 255, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, haloR, 0, Math.PI * 2);
      ctx.stroke();

      // Tail-brake glow behind rear bumper
      ctx.fillStyle = 'rgba(255, 77, 109, 0.85)';
      ctx.fillRect(-14, -5.5, 3, 3.2);
      ctx.fillRect(-14, 2.3, 3, 3.2);
    }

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

    // 8. Fog-of-war atmospheric outer darkness vignette & perimeter ring on Lv.3+
    if (fogRadiusPx !== null) {
      const rPx = fogRadiusPx;
      const fogGrad = ctx.createRadialGradient(px, py, rPx * 0.72, px, py, rPx * 1.12);
      fogGrad.addColorStop(0, 'rgba(10, 14, 24, 0)');
      fogGrad.addColorStop(1, 'rgba(10, 14, 24, 0.78)');
      ctx.fillStyle = fogGrad;
      ctx.fillRect(0, 0, w, h);

      // Re-draw neutral dotted road skeletons above the radial fog vignette (strictly outside the radar radius)
      // so fog-of-war roads maintain >= 3:1 contrast without leaking road conditions or overlapping visible roads.
      if (renderedEdges.length > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.arc(px, py, rPx, 0, Math.PI * 2, true);
        ctx.clip('evenodd');
        ctx.strokeStyle = '#7284a8';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.setLineDash([2, 6]);
        for (const item of renderedEdges) {
          ctx.beginPath();
          ctx.moveTo(item.ax, item.ay);
          ctx.lineTo(item.bx, item.by);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();
      }

      ctx.strokeStyle = 'rgba(56, 232, 255, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(px, py, rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 9. Foreground slanted rain streaks & combo radial speed lines (below tactical text/badges)
    this.fx.drawForegroundAtmosphere(ctx, w, h, px, py);

    // 10. Post-fog crisp tactical UI pass: choice rings, 1-9 badges, visible speed badges, signal countdowns, labels
    for (const choice of choices) {
      const choiceNum = choiceIndexMap.get(choice.toNodeId);
      if (choiceNum === undefined) continue;
      const [nx, ny] = this.toScreen(choice.node.x, choice.node.y);
      const isQueued = this.queuedNextNodeId === choice.toNodeId;
      const pulse = 18 + Math.sin(this.animTimeSec * 7) * 3;

      ctx.save();
      ctx.strokeStyle = isQueued ? '#ffe066' : 'rgba(56, 232, 255, 0.95)';
      ctx.lineWidth = isQueued ? 3.5 : 2.2;
      ctx.setLineDash(isQueued ? [] : [6, 4]);
      ctx.beginPath();
      ctx.arc(nx, ny, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      if (isQueued) {
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        const tickIn = pulse - 3;
        const tickOut = pulse + 5;
        for (let i = 0; i < 4; i++) {
          const ang = (Math.PI / 2) * i;
          const cos = Math.cos(ang);
          const sin = Math.sin(ang);
          ctx.beginPath();
          ctx.moveTo(nx + cos * tickIn, ny + sin * tickIn);
          ctx.lineTo(nx + cos * tickOut, ny + sin * tickOut);
          ctx.stroke();
        }
      }

      // Numeric shortcut badge (1-9)
      if (choiceNum <= 9) {
        const bx = nx + 18;
        const by = ny - 12;
        ctx.fillStyle = isQueued ? '#ffe066' : '#0c101c';
        ctx.strokeStyle = isQueued ? '#0c101c' : '#38e8ff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(bx, by, 8.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isQueued ? '#0c101c' : '#eef4ff';
        ctx.font = '700 10px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${choiceNum}`, bx, by + 0.5);
      }
      ctx.restore();
    }

    for (const edge of this.level.edges) {
      const a = this.nodeMap.get(edge.from);
      const b = this.nodeMap.get(edge.to);
      if (!a || !b) continue;
      const midWx = (a.x + b.x) * 0.5;
      const midWy = (a.y + b.y) * 0.5;
      // Strict midpoint gating: never leak speed limits or dynamic jam pills outside visibilityRadiusM
      if (!this.isVisible(midWx, midWy)) continue;
      const [ax, ay] = this.toScreen(a.x, a.y);
      const [bx, by] = this.toScreen(b.x, b.y);
      const mx = (ax + bx) * 0.5;
      const my = (ay + by) * 0.5;
      const cond = getEffectiveCondition(edge, this.elapsedSec);
      const spec = CONDITION_SPECS[cond];
      const kmh = Math.round(getEffectiveSpeedLimit(edge, this.elapsedSec) * 3.6);

      ctx.save();
      ctx.fillStyle = 'rgba(12, 16, 28, 0.88)';
      ctx.fillRect(mx - 22, my - 10, 44, 18);
      ctx.fillStyle = spec.color;
      ctx.font = '600 10px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${kmh}`, mx, my - 1);

      const jamInfo = this.getDynamicJamCountdown(edge, this.elapsedSec);
      if (jamInfo) {
        const pillW = 42;
        const pillH = 18;
        const pillX = mx + 25;
        const pillY = my - 10;
        const secs = Math.max(1, Math.ceil(jamInfo.remainingSec));
        const label = jamInfo.jammed ? `堵 ${secs}s` : `畅 ${secs}s`;

        this.drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 9);
        ctx.fillStyle = jamInfo.jammed ? 'rgba(62, 14, 28, 0.92)' : 'rgba(16, 36, 46, 0.9)';
        ctx.fill();
        ctx.strokeStyle = jamInfo.jammed ? 'rgba(255, 77, 109, 0.85)' : 'rgba(255, 212, 59, 0.72)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.fillStyle = jamInfo.jammed ? '#ff9db0' : '#ffe066';
        ctx.font = '700 10px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, pillX + pillW * 0.5, pillY + pillH * 0.5);
      }
      ctx.restore();
    }

    for (const node of this.level.nodes) {
      const [nx, ny] = this.toScreen(node.x, node.y);
      const vis = this.isVisible(node.x, node.y);
      const isOrigin = node.id === this.level.originId;
      const isDest = node.id === this.level.destinationId;

      // Signal countdown arc (solid green vs dashed red) and labeled pill backdrop
      if (node.signal && vis) {
        const sig = getSignalState(node.signal, this.elapsedSec);
        const totalPhase = sig.isGreen ? node.signal.greenSec : node.signal.redSec;
        const frac = Math.max(0, Math.min(1, sig.phaseRemainingSec / totalPhase));
        ctx.save();
        ctx.strokeStyle = sig.isGreen ? '#32f59a' : '#ff4d6d';
        ctx.lineWidth = 4;
        ctx.setLineDash(sig.isGreen ? [] : [4, 3]);
        ctx.beginPath();
        ctx.arc(nx, ny, 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();
        ctx.setLineDash([]);

        // Compact dark pill with explicit 绿/红 text prefix + countdown
        const label = `${sig.isGreen ? '绿' : '红'} ${Math.ceil(sig.phaseRemainingSec)}s`;
        ctx.font = '700 10px ui-monospace, Consolas, "PingFang SC", sans-serif';
        const pillW = Math.max(38, Math.ceil(ctx.measureText(label).width) + 10);
        const pillH = 15;
        const pillX = nx - pillW * 0.5;
        const pillY = ny - 33;
        const pillR = pillH * 0.5;

        ctx.fillStyle = 'rgba(10, 14, 24, 0.92)';
        ctx.strokeStyle = sig.isGreen ? 'rgba(50, 245, 154, 0.7)' : 'rgba(255, 77, 109, 0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pillX + pillR, pillY);
        ctx.lineTo(pillX + pillW - pillR, pillY);
        ctx.arcTo(pillX + pillW, pillY, pillX + pillW, pillY + pillR, pillR);
        ctx.arcTo(pillX + pillW, pillY + pillH, pillX + pillW - pillR, pillY + pillH, pillR);
        ctx.lineTo(pillX + pillR, pillY + pillH);
        ctx.arcTo(pillX, pillY + pillH, pillX, pillY + pillR, pillR);
        ctx.arcTo(pillX, pillY, pillX + pillR, pillY, pillR);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = sig.isGreen ? '#9dffce' : '#ff9db0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, nx, pillY + pillH * 0.5 + 0.5);
        ctx.restore();
      }

      if (node.label && (vis || isOrigin || isDest)) {
        ctx.fillStyle = isDest ? '#ffe066' : 'rgba(226, 236, 255, 0.92)';
        ctx.font = '600 11px "Segoe UI", "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(node.label, nx, ny + 22);
      }
    }

    // Draw arrival ETA badges above signal countdowns (or below labels if near top HUD overlays)
    for (const preview of previewChoices) {
      const [nx, ny] = this.toScreen(preview.choice.node.x, preview.choice.node.y);
      const badgeY = ny < 108 ? ny + 39 : ny - 39;
      let text: string;
      let bg: string;
      let border: string;
      let fg: string;

      if (!preview.inHorizon) {
        text = `>${this.level.predictHorizonSec}s`;
        bg = 'rgba(20, 27, 45, 0.92)';
        border = 'rgba(147, 164, 200, 0.55)';
        fg = '#93a4c8';
      } else if (preview.predictedGreen === true) {
        text = `绿 ${preview.etaSec.toFixed(1)}s`;
        bg = 'rgba(11, 44, 34, 0.94)';
        border = 'rgba(50, 245, 154, 0.9)';
        fg = '#9dffce';
      } else if (preview.predictedGreen === false) {
        text = `红 ${preview.etaSec.toFixed(1)}s`;
        bg = 'rgba(58, 15, 28, 0.94)';
        border = 'rgba(255, 77, 109, 0.9)';
        fg = '#ff9db0';
      } else {
        text = `到 ${preview.etaSec.toFixed(1)}s`;
        bg = 'rgba(42, 34, 14, 0.94)';
        border = 'rgba(255, 224, 102, 0.85)';
        fg = '#ffe066';
      }

      ctx.save();
      ctx.font = '700 10px ui-monospace, Consolas, monospace';
      const pillW = Math.max(44, Math.ceil(ctx.measureText(text).width) + 12);
      const pillH = 17;
      this.drawRoundedRect(ctx, nx - pillW * 0.5, badgeY - pillH * 0.5, pillW, pillH, 8.5);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.strokeStyle = border;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.fillStyle = fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, nx, badgeY + 0.5);
      ctx.restore();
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

    // 11. Floating feedback popups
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
    this.updateCamera(dt);
    this.animTimeSec += dt;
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
    this.canvas.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.canvas.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('pointerdown', this.handleCanvasClick);
    this.canvas.removeEventListener('pointermove', this.handleCanvasMove);
    this.canvas.removeEventListener('pointerleave', this.handleCanvasLeave);
    this.fx.dispose();
    this.audio.dispose();
  }
}
