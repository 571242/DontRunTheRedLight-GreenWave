import { getSignalState } from '../sim/physics';
import type { LevelSpec, RoadNode } from '../sim/types';

export type ScreenProjectFn = (wx: number, wy: number) => [number, number];
export type VisibilityCheckFn = (wx: number, wy: number) => boolean;

export interface FxUpdateInput {
  dt: number;
  width: number;
  height: number;
  playerX: number;
  playerY: number;
  playerAngle: number;
  speedMps: number;
  rivalX: number;
  rivalY: number;
  rivalVisible: boolean;
  greenCombo: number;
  coasting: boolean;
  finished: boolean;
  elapsedSec: number;
}

interface CityBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  depth: number; // 0 = deep background, 1 = mid-layer
  shade: string;
  trimColor: string | null;
  windows: Array<{ rx: number; ry: number; rw: number; rh: number; color: string }>;
}

interface RainStreak {
  x: number;
  y: number;
  len: number;
  speed: number;
  alpha: number;
  width: number;
}

interface RainSplash {
  active: boolean;
  x: number;
  y: number;
  age: number;
  maxAge: number;
  maxRadius: number;
}

interface TrailSample {
  x: number;
  y: number;
  angle: number;
  speedMps: number;
  breakBefore: boolean;
}

const MAX_RAIN_STREAKS = 110;
const MAX_RAIN_SPLASHES = 48;
const MAX_PLAYER_TRAIL = 28;
const MAX_RIVAL_TRAIL = 20;
const MAX_CAMERA_ZOOM_DELTA = 0.024; // Strictly under 3% zoom

function createSeededRandom(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pointToSegmentDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) {
    const ox = px - ax;
    const oy = py - ay;
    return ox * ox + oy * oy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  const ox = px - cx;
  const oy = py - cy;
  return ox * ox + oy * oy;
}

export class AtmosphereFx {
  private level: LevelSpec | null = null;
  private worldCenterX = 0;
  private worldCenterY = 0;
  private difficulty = 1;
  private cityBlocks: CityBlock[] = [];

  // Fixed-size pools
  private readonly rainStreaks: RainStreak[] = [];
  private readonly rainSplashes: RainSplash[] = [];
  private activeRainCount = 40;
  private activeSplashCap = 18;
  private splashSpawnTimer = 0;
  private rainInitialized = false;
  private lastViewportW = 960;
  private lastViewportH = 540;

  // Fixed-size trail ring buffers
  private readonly playerTrail: TrailSample[] = [];
  private playerTrailHead = 0;
  private playerTrailCount = 0;
  private lastPlayerSampleX = 0;
  private lastPlayerSampleY = 0;
  private hasPlayerSample = false;

  private readonly rivalTrail: TrailSample[] = [];
  private rivalTrailHead = 0;
  private rivalTrailCount = 0;
  private lastRivalSampleX = 0;
  private lastRivalSampleY = 0;
  private wasRivalVisible = false;

  // Dynamic atmospheric state
  private fxClock = 0;
  private radarAngle = -Math.PI * 0.35;
  private cameraZoom = 1;
  private speedLineIntensity = 0;
  private lastPlayerX = 0;
  private lastPlayerY = 0;

  // Reduced motion preference
  private prefersReducedMotion = false;
  private motionMediaQuery: MediaQueryList | null = null;
  private handleMotionChange = (e: MediaQueryListEvent): void => {
    this.prefersReducedMotion = e.matches;
    if (this.prefersReducedMotion) {
      this.cameraZoom = 1;
      this.speedLineIntensity = 0;
    }
  };

  constructor() {
    for (let i = 0; i < MAX_RAIN_STREAKS; i++) {
      this.rainStreaks.push({
        x: 0,
        y: 0,
        len: 16,
        speed: 480,
        alpha: 0.2,
        width: 1
      });
    }
    for (let i = 0; i < MAX_RAIN_SPLASHES; i++) {
      this.rainSplashes.push({
        active: false,
        x: 0,
        y: 0,
        age: 0,
        maxAge: 0.45,
        maxRadius: 9
      });
    }
    for (let i = 0; i < MAX_PLAYER_TRAIL; i++) {
      this.playerTrail.push({ x: 0, y: 0, angle: 0, speedMps: 0, breakBefore: false });
    }
    for (let i = 0; i < MAX_RIVAL_TRAIL; i++) {
      this.rivalTrail.push({ x: 0, y: 0, angle: 0, speedMps: 0, breakBefore: false });
    }

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.motionMediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.prefersReducedMotion = this.motionMediaQuery.matches;
      this.motionMediaQuery.addEventListener?.('change', this.handleMotionChange);
    }
  }

  public configureLevel(level: LevelSpec): void {
    this.level = level;
    this.difficulty = level.difficulty;
    this.activeRainCount = Math.min(MAX_RAIN_STREAKS, 28 + this.difficulty * 20);
    this.activeSplashCap = Math.min(MAX_RAIN_SPLASHES, 10 + this.difficulty * 9);
    this.buildCityBlocks(level);
    this.reset();
  }

  public reset(): void {
    this.playerTrailHead = 0;
    this.playerTrailCount = 0;
    this.hasPlayerSample = false;

    this.rivalTrailHead = 0;
    this.rivalTrailCount = 0;
    this.wasRivalVisible = false;

    for (let i = 0; i < MAX_RAIN_SPLASHES; i++) {
      this.rainSplashes[i].active = false;
      this.rainSplashes[i].age = 0;
    }

    this.splashSpawnTimer = 0;
    this.cameraZoom = 1;
    this.speedLineIntensity = 0;
    this.radarAngle = -Math.PI * 0.35;

    if (this.level) {
      const origin = this.level.nodes.find((n) => n.id === this.level!.originId);
      if (origin) {
        this.lastPlayerX = origin.x;
        this.lastPlayerY = origin.y;
      }
    }
  }

  public getCameraZoom(): number {
    return this.prefersReducedMotion ? 1 : this.cameraZoom;
  }

  public isReducedMotion(): boolean {
    return this.prefersReducedMotion;
  }

  public update(input: FxUpdateInput): void {
    const dt = Math.max(0, Math.min(input.dt, 0.05));
    this.fxClock += dt;
    this.lastPlayerX = input.playerX;
    this.lastPlayerY = input.playerY;

    const w = Math.max(input.width, 320);
    const h = Math.max(input.height, 280);
    if (!this.rainInitialized || Math.abs(w - this.lastViewportW) > 40 || Math.abs(h - this.lastViewportH) > 40) {
      this.seedRainViewport(w, h);
    }

    // Rotate fog radar sweep beam smoothly
    const radarSpeedRad = this.difficulty >= 4 ? 1.55 : 1.15;
    this.radarAngle = (this.radarAngle + dt * radarSpeedRad) % (Math.PI * 2);

    // Camera breathing zoom during green-wave combos >= 2
    if (this.prefersReducedMotion || input.finished || input.greenCombo < 2) {
      const lerpOut = Math.min(1, dt * 4.5);
      this.cameraZoom += (1 - this.cameraZoom) * lerpOut;
      this.speedLineIntensity += (0 - this.speedLineIntensity) * lerpOut;
    } else {
      const comboTier = Math.min(input.greenCombo - 1, 5);
      const baseBoost = 0.0065 + comboTier * 0.0032; // up to ~0.0225
      const breathWave = 0.68 + 0.32 * Math.sin(this.fxClock * 2.8);
      const targetZoom = 1 + Math.min(MAX_CAMERA_ZOOM_DELTA, baseBoost * breathWave);
      const lerpIn = Math.min(1, dt * 3.8);
      this.cameraZoom += (targetZoom - this.cameraZoom) * lerpIn;

      const speedFactor = Math.max(0, Math.min(1, (input.speedMps - 5) / 14));
      const targetLines = Math.min(1, (0.28 + comboTier * 0.14) * speedFactor);
      this.speedLineIntensity += (targetLines - this.speedLineIntensity) * Math.min(1, dt * 4.2);
    }

    // Update slanted rain streaks
    const windRatio = -0.24 - this.difficulty * 0.025;
    for (let i = 0; i < this.activeRainCount; i++) {
      const s = this.rainStreaks[i];
      const vy = s.speed;
      const vx = vy * windRatio;
      s.x += vx * dt;
      s.y += vy * dt;
      if (s.y - s.len > h || s.x + s.len < -40) {
        s.y = -Math.random() * 60 - s.len;
        s.x = Math.random() * (w + 140);
      }
    }

    // Update raindrop splashes
    const spawnInterval = Math.max(0.022, 0.11 - this.difficulty * 0.018);
    this.splashSpawnTimer += dt;
    while (this.splashSpawnTimer >= spawnInterval) {
      this.splashSpawnTimer -= spawnInterval;
      this.spawnRainSplash(w, h);
    }
    for (let i = 0; i < this.activeSplashCap; i++) {
      const sp = this.rainSplashes[i];
      if (!sp.active) continue;
      sp.age += dt;
      if (sp.age >= sp.maxAge) {
        sp.active = false;
      }
    }

    // Sample player taxi taillight ribbon
    if (!this.hasPlayerSample) {
      this.pushPlayerTrail(input.playerX, input.playerY, input.playerAngle, input.speedMps, true);
      this.hasPlayerSample = true;
    } else {
      const dist = Math.hypot(input.playerX - this.lastPlayerSampleX, input.playerY - this.lastPlayerSampleY);
      if (dist >= 3.2 && input.speedMps > 0.6) {
        const breakBefore = dist > 48;
        this.pushPlayerTrail(input.playerX, input.playerY, input.playerAngle, input.speedMps, breakBefore);
      } else if (input.speedMps <= 0.3 && this.playerTrailCount > 0 && Math.random() < dt * 6) {
        // Gently shorten trail while stopped at red lights
        this.playerTrailCount = Math.max(0, this.playerTrailCount - 1);
      }
    }

    // Sample rival AI taillight ribbon
    if (input.rivalVisible) {
      const dist = Math.hypot(input.rivalX - this.lastRivalSampleX, input.rivalY - this.lastRivalSampleY);
      if (!this.wasRivalVisible) {
        this.pushRivalTrail(input.rivalX, input.rivalY, 0, 12, true);
      } else if (dist >= 4.0) {
        const angle = Math.atan2(input.rivalY - this.lastRivalSampleY, input.rivalX - this.lastRivalSampleX);
        this.pushRivalTrail(input.rivalX, input.rivalY, angle, 12, dist > 48);
      }
    }
    this.wasRivalVisible = input.rivalVisible;
  }

  public drawBackdropAndCity(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    toScreen: ScreenProjectFn,
    effectiveScale: number
  ): void {
    // Deep rain-slicked night gradient backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#090d18');
    bgGrad.addColorStop(0.55, '#0e1424');
    bgGrad.addColorStop(1, '#0b101d');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle parallax offset tied to player taxi position relative to level center
    const relX = this.lastPlayerX - this.worldCenterX;
    const relY = this.lastPlayerY - this.worldCenterY;

    // Subtle cyberpunk city grid with slight depth parallax
    const gridStep = 44;
    const gridShiftX = ((-relX * 0.03 * effectiveScale) % gridStep + gridStep) % gridStep;
    const gridShiftY = ((-relY * 0.03 * effectiveScale) % gridStep + gridStep) % gridStep;
    ctx.strokeStyle = 'rgba(105, 138, 198, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = gridShiftX; x < w; x += gridStep) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = gridShiftY; y < h; y += gridStep) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Stylized dark city block footprints behind the road network
    for (let i = 0; i < this.cityBlocks.length; i++) {
      const b = this.cityBlocks[i];
      const parallaxFactor = b.depth === 0 ? -0.055 : -0.028;
      const wx = b.x + relX * parallaxFactor;
      const wy = b.y + relY * parallaxFactor;
      const [sx, sy] = toScreen(wx, wy);
      const sw = b.w * effectiveScale;
      const sh = b.h * effectiveScale;

      if (sx + sw < -20 || sx > w + 20 || sy + sh < -20 || sy > h + 20) {
        continue;
      }

      // Soft drop shadow for architectural depth
      ctx.fillStyle = 'rgba(4, 7, 14, 0.55)';
      ctx.fillRect(sx + 3, sy + 4, sw, sh);

      // Block roof footprint
      ctx.fillStyle = b.shade;
      ctx.fillRect(sx, sy, sw, sh);

      // Subtle rooftop neon edge trim
      ctx.strokeStyle = b.trimColor ?? 'rgba(92, 122, 178, 0.14)';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, sy + 0.5, Math.max(1, sw - 1), Math.max(1, sh - 1));

      // Tiny lit window pips on mid-layer blocks
      for (let j = 0; j < b.windows.length; j++) {
        const win = b.windows[j];
        ctx.fillStyle = win.color;
        ctx.fillRect(sx + win.rx * sw, sy + win.ry * sh, Math.max(2, win.rw * sw), Math.max(1.5, win.rh * sh));
      }
    }
  }

  public drawWetSurfaceAndSplashes(
    ctx: CanvasRenderingContext2D,
    nodes: readonly RoadNode[],
    elapsedSec: number,
    toScreen: ScreenProjectFn,
    isVisible: VisibilityCheckFn
  ): void {
    ctx.save();
    // Wet-asphalt signal reflections beneath visible intersections
    const wetness = 0.7 + this.difficulty * 0.12;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node.signal || !isVisible(node.x, node.y)) continue;
      const [nx, ny] = toScreen(node.x, node.y);
      const sig = getSignalState(node.signal, elapsedSec);
      const shimmer = 0.88 + 0.12 * Math.sin(this.fxClock * 5.2 + i * 1.7);
      const alpha = Math.min(0.36, 0.21 * wetness * shimmer);
      const radius = 34 + this.difficulty * 3;

      ctx.save();
      ctx.translate(nx, ny + 4);
      ctx.scale(1.18, 0.78);
      const grad = ctx.createRadialGradient(0, 0, 3, 0, 0, radius);
      if (sig.isGreen) {
        grad.addColorStop(0, `rgba(50, 245, 154, ${alpha})`);
        grad.addColorStop(0.5, `rgba(38, 210, 175, ${alpha * 0.42})`);
        grad.addColorStop(1, 'rgba(50, 245, 154, 0)');
      } else {
        grad.addColorStop(0, `rgba(255, 77, 109, ${alpha})`);
        grad.addColorStop(0.5, `rgba(255, 58, 120, ${alpha * 0.42})`);
        grad.addColorStop(1, 'rgba(255, 77, 109, 0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Expanding circular raindrop splashes on wet asphalt
    ctx.lineWidth = 1;
    for (let i = 0; i < this.activeSplashCap; i++) {
      const sp = this.rainSplashes[i];
      if (!sp.active) continue;
      const t = sp.age / sp.maxAge;
      const r = 1.5 + t * sp.maxRadius;
      const alpha = (1 - t) * (0.2 + this.difficulty * 0.035);
      ctx.strokeStyle = `rgba(148, 216, 255, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, r, r * 0.72, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  public drawRadarSweep(
    ctx: CanvasRenderingContext2D,
    playerScreenX: number,
    playerScreenY: number,
    radiusPx: number
  ): void {
    if (radiusPx <= 4) return;
    ctx.save();
    ctx.translate(playerScreenX, playerScreenY);

    // Subtle concentric range ring inside radar zone
    ctx.strokeStyle = 'rgba(56, 232, 255, 0.11)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, radiusPx * 0.55, 0, Math.PI * 2);
    ctx.stroke();

    // Translucent rotating sweep wedge (faded slices for smooth angular tail)
    const sweepArc = 0.82; // ~47 degrees
    const slices = 7;
    const step = sweepArc / slices;
    for (let i = 0; i < slices; i++) {
      const frac = (i + 1) / slices;
      const a0 = this.radarAngle - sweepArc + i * step;
      const a1 = a0 + step + 0.01;
      ctx.fillStyle = `rgba(56, 232, 255, ${(frac * frac * 0.14).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, radiusPx, a0, a1);
      ctx.closePath();
      ctx.fill();
    }

    // Crisp leading radar scan beam
    const beamGrad = ctx.createLinearGradient(
      0,
      0,
      Math.cos(this.radarAngle) * radiusPx,
      Math.sin(this.radarAngle) * radiusPx
    );
    beamGrad.addColorStop(0, 'rgba(56, 232, 255, 0.12)');
    beamGrad.addColorStop(0.7, 'rgba(56, 232, 255, 0.45)');
    beamGrad.addColorStop(1, 'rgba(157, 255, 245, 0.72)');
    ctx.strokeStyle = beamGrad;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(this.radarAngle) * radiusPx, Math.sin(this.radarAngle) * radiusPx);
    ctx.stroke();

    // Subtle glowing arc along the leading rim
    ctx.strokeStyle = 'rgba(120, 245, 255, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, radiusPx, this.radarAngle - 0.28, this.radarAngle);
    ctx.stroke();

    ctx.restore();
  }

  public drawTaillightTrails(
    ctx: CanvasRenderingContext2D,
    toScreen: ScreenProjectFn,
    isVisible: VisibilityCheckFn
  ): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Rival AI car violet taillight ribbon
    if (this.rivalTrailCount >= 2) {
      for (let i = 1; i < this.rivalTrailCount; i++) {
        const prev = this.getRivalTrailSample(i - 1);
        const curr = this.getRivalTrailSample(i);
        if (curr.breakBefore) continue;
        if (!isVisible(curr.x, curr.y) && !isVisible(prev.x, prev.y)) continue;
        const t = i / this.rivalTrailCount;
        const [x0, y0] = toScreen(prev.x, prev.y);
        const [x1, y1] = toScreen(curr.x, curr.y);
        ctx.strokeStyle = `rgba(192, 132, 252, ${(t * 0.45).toFixed(3)})`;
        ctx.lineWidth = 2 + t * 2.5;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
    }

    // Player taxi twin crimson/amber taillight ribbons
    if (this.playerTrailCount >= 2) {
      const twinOffsetPx = 4.2;
      for (let i = 1; i < this.playerTrailCount; i++) {
        const prev = this.getPlayerTrailSample(i - 1);
        const curr = this.getPlayerTrailSample(i);
        if (curr.breakBefore) continue;

        const t = i / this.playerTrailCount;
        const speedBoost = Math.min(1, curr.speedMps / 16);
        const alpha = t * (0.28 + 0.46 * speedBoost);
        const [x0, y0] = toScreen(prev.x, prev.y);
        const [x1, y1] = toScreen(curr.x, curr.y);

        const nx0 = -Math.sin(prev.angle) * twinOffsetPx;
        const ny0 = Math.cos(prev.angle) * twinOffsetPx;
        const nx1 = -Math.sin(curr.angle) * twinOffsetPx;
        const ny1 = Math.cos(curr.angle) * twinOffsetPx;

        // Soft outer glow
        ctx.strokeStyle = `rgba(255, 56, 96, ${(alpha * 0.38).toFixed(3)})`;
        ctx.lineWidth = 4.5 + t * 3.5;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        // Twin crisp taillight streaks
        ctx.strokeStyle = `rgba(255, 92, 118, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.4 + t * 1.4;
        ctx.beginPath();
        ctx.moveTo(x0 + nx0, y0 + ny0);
        ctx.lineTo(x1 + nx1, y1 + ny1);
        ctx.moveTo(x0 - nx0, y0 - ny0);
        ctx.lineTo(x1 - nx1, y1 - ny1);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  public drawForegroundAtmosphere(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    playerScreenX: number,
    playerScreenY: number
  ): void {
    ctx.save();

    // Slanted foreground rain streaks
    const windRatio = -0.24 - this.difficulty * 0.025;
    ctx.lineCap = 'round';
    for (let i = 0; i < this.activeRainCount; i++) {
      const s = this.rainStreaks[i];
      const dx = s.len * windRatio;
      const dy = s.len;
      ctx.strokeStyle = `rgba(176, 224, 255, ${s.alpha.toFixed(3)})`;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x + dx, s.y + dy);
      ctx.stroke();
    }

    // Combo radial speed lines around viewport perimeter
    if (!this.prefersReducedMotion && this.speedLineIntensity > 0.02) {
      const lineCount = 24;
      const outerR = Math.hypot(w, h) * 0.62;
      const innerR = Math.min(w, h) * 0.36;
      const phase = this.fxClock * 7.5;

      for (let i = 0; i < lineCount; i++) {
        const angle = (i / lineCount) * Math.PI * 2 + Math.sin(i * 3.1) * 0.04;
        const pulse = 0.55 + 0.45 * Math.sin(phase + i * 2.1);
        const startR = innerR + ((phase * 38 + i * 47) % (outerR - innerR)) * 0.45;
        const len = 34 + pulse * 52;
        const x0 = playerScreenX + Math.cos(angle) * startR;
        const y0 = playerScreenY + Math.sin(angle) * startR;
        const x1 = playerScreenX + Math.cos(angle) * (startR + len);
        const y1 = playerScreenY + Math.sin(angle) * (startR + len);
        const alpha = this.speedLineIntensity * pulse * 0.24;

        ctx.strokeStyle = i % 3 === 0 ? `rgba(255, 224, 102, ${alpha.toFixed(3)})` : `rgba(56, 232, 255, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  public dispose(): void {
    this.motionMediaQuery?.removeEventListener?.('change', this.handleMotionChange);
    this.motionMediaQuery = null;
    this.reset();
  }

  private buildCityBlocks(level: LevelSpec): void {
    const blocks: CityBlock[] = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const nodeMap = new Map<string, RoadNode>();
    for (const n of level.nodes) {
      nodeMap.set(n.id, n);
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y);
      maxY = Math.max(maxY, n.y);
    }
    this.worldCenterX = (minX + maxX) * 0.5;
    this.worldCenterY = (minY + maxY) * 0.5;

    const segments: Array<{ ax: number; ay: number; bx: number; by: number }> = [];
    for (const e of level.edges) {
      const a = nodeMap.get(e.from);
      const b = nodeMap.get(e.to);
      if (a && b) segments.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
    }

    const rand = createSeededRandom(level.id);
    const pad = 95;
    const stepX = 56;
    const stepY = 52;
    const trims = ['rgba(56, 232, 255, 0.16)', 'rgba(192, 132, 252, 0.14)', 'rgba(255, 212, 59, 0.12)', null, null];
    const winColors = ['rgba(255, 216, 118, 0.22)', 'rgba(56, 232, 255, 0.2)', 'rgba(192, 132, 252, 0.18)'];

    for (let gx = minX - pad; gx <= maxX + pad; gx += stepX) {
      for (let gy = minY - pad; gy <= maxY + pad; gy += stepY) {
        if (rand() < 0.24) continue;
        const bw = 22 + rand() * 26;
        const bh = 20 + rand() * 24;
        const bx = gx + (rand() - 0.5) * 18;
        const by = gy + (rand() - 0.5) * 16;
        const cx = bx + bw * 0.5;
        const cy = by + bh * 0.5;

        // Avoid placing blocks directly on top of road corridors
        const clearance = Math.max(bw, bh) * 0.52 + 16;
        const clearanceSq = clearance * clearance;
        let overlapsRoad = false;
        for (let i = 0; i < segments.length; i++) {
          const seg = segments[i];
          if (pointToSegmentDistSq(cx, cy, seg.ax, seg.ay, seg.bx, seg.by) < clearanceSq) {
            overlapsRoad = true;
            break;
          }
        }
        if (overlapsRoad) continue;

        const depth = rand() < 0.45 ? 0 : 1;
        const shade = depth === 0 ? 'rgba(16, 23, 40, 0.72)' : 'rgba(22, 31, 54, 0.82)';
        const trimColor = depth === 1 ? trims[Math.floor(rand() * trims.length)] : null;
        const windows: CityBlock['windows'] = [];
        if (depth === 1) {
          const winCount = 1 + Math.floor(rand() * 3);
          for (let k = 0; k < winCount; k++) {
            windows.push({
              rx: 0.15 + rand() * 0.62,
              ry: 0.16 + rand() * 0.62,
              rw: 0.12 + rand() * 0.1,
              rh: 0.08 + rand() * 0.07,
              color: winColors[Math.floor(rand() * winColors.length)]
            });
          }
        }

        blocks.push({ x: bx, y: by, w: bw, h: bh, depth, shade, trimColor, windows });
      }
    }

    // Draw deep background blocks first, then mid-layer blocks
    blocks.sort((a, b) => a.depth - b.depth);
    this.cityBlocks = blocks;
  }

  private seedRainViewport(w: number, h: number): void {
    this.lastViewportW = w;
    this.lastViewportH = h;
    this.rainInitialized = true;
    for (let i = 0; i < MAX_RAIN_STREAKS; i++) {
      const s = this.rainStreaks[i];
      s.x = Math.random() * (w + 120);
      s.y = Math.random() * h;
      s.len = 12 + Math.random() * (10 + this.difficulty * 2.5);
      s.speed = 420 + Math.random() * 240 + this.difficulty * 35;
      s.alpha = 0.09 + Math.random() * (0.12 + this.difficulty * 0.025);
      s.width = Math.random() < 0.25 ? 1.4 : 0.9;
    }
  }

  private spawnRainSplash(w: number, h: number): void {
    for (let i = 0; i < this.activeSplashCap; i++) {
      const sp = this.rainSplashes[i];
      if (!sp.active) {
        sp.active = true;
        sp.x = Math.random() * w;
        sp.y = Math.random() * h;
        sp.age = 0;
        sp.maxAge = 0.34 + Math.random() * 0.28;
        sp.maxRadius = 6 + Math.random() * (5 + this.difficulty * 1.4);
        return;
      }
    }
  }

  private pushPlayerTrail(x: number, y: number, angle: number, speedMps: number, breakBefore: boolean): void {
    const slot = this.playerTrail[this.playerTrailHead];
    slot.x = x;
    slot.y = y;
    slot.angle = angle;
    slot.speedMps = speedMps;
    slot.breakBefore = breakBefore;
    this.playerTrailHead = (this.playerTrailHead + 1) % MAX_PLAYER_TRAIL;
    if (this.playerTrailCount < MAX_PLAYER_TRAIL) {
      this.playerTrailCount++;
    }
    this.lastPlayerSampleX = x;
    this.lastPlayerSampleY = y;
  }

  private getPlayerTrailSample(oldestIndex: number): TrailSample {
    const start = (this.playerTrailHead - this.playerTrailCount + MAX_PLAYER_TRAIL) % MAX_PLAYER_TRAIL;
    return this.playerTrail[(start + oldestIndex) % MAX_PLAYER_TRAIL];
  }

  private pushRivalTrail(x: number, y: number, angle: number, speedMps: number, breakBefore: boolean): void {
    const slot = this.rivalTrail[this.rivalTrailHead];
    slot.x = x;
    slot.y = y;
    slot.angle = angle;
    slot.speedMps = speedMps;
    slot.breakBefore = breakBefore;
    this.rivalTrailHead = (this.rivalTrailHead + 1) % MAX_RIVAL_TRAIL;
    if (this.rivalTrailCount < MAX_RIVAL_TRAIL) {
      this.rivalTrailCount++;
    }
    this.lastRivalSampleX = x;
    this.lastRivalSampleY = y;
  }

  private getRivalTrailSample(oldestIndex: number): TrailSample {
    const start = (this.rivalTrailHead - this.rivalTrailCount + MAX_RIVAL_TRAIL) % MAX_RIVAL_TRAIL;
    return this.rivalTrail[(start + oldestIndex) % MAX_RIVAL_TRAIL];
  }
}
