import { getNodeMap } from '../sim/physics';
import type { LevelSpec, RoadNode } from '../sim/types';
import type { FinishSummary } from './game';

type RouteId = 'optimal' | 'auto' | 'player';

interface RouteStyle {
  id: RouteId;
  color: string;
  glow: string;
  lineWidth: number;
  dash: number[];
}

const ROUTE_STYLES: RouteStyle[] = [
  {
    id: 'optimal',
    color: '#32f59a',
    glow: 'rgba(50, 245, 154, 0.35)',
    lineWidth: 2.5,
    dash: [3, 5]
  },
  {
    id: 'auto',
    color: '#c084fc',
    glow: 'rgba(192, 132, 252, 0.35)',
    lineWidth: 2.8,
    dash: [8, 5]
  },
  {
    id: 'player',
    color: '#ffd43b',
    glow: 'rgba(255, 212, 59, 0.45)',
    lineWidth: 3.2,
    dash: []
  }
];

function undirectedEdgeKey(a: string, b: string): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

function collectEdgeRoutes(
  routes: Array<{ id: RouteId; path: string[] }>
): Map<string, RouteId[]> {
  const edgeMap = new Map<string, Set<RouteId>>();
  for (const route of routes) {
    for (let i = 0; i < route.path.length - 1; i++) {
      const from = route.path[i];
      const to = route.path[i + 1];
      if (!from || !to || from === to) continue;
      const key = undirectedEdgeKey(from, to);
      let set = edgeMap.get(key);
      if (!set) {
        set = new Set<RouteId>();
        edgeMap.set(key, set);
      }
      set.add(route.id);
    }
  }
  const ordered = new Map<string, RouteId[]>();
  const priority: RouteId[] = ['optimal', 'auto', 'player'];
  for (const [key, set] of edgeMap.entries()) {
    ordered.set(
      key,
      priority.filter((id) => set.has(id))
    );
  }
  return ordered;
}

function computeLateralOffset(index: number, count: number): number {
  if (count <= 1) return 0;
  if (count === 2) return index === 0 ? -3.2 : 3.2;
  const slots = [-4.4, 0, 4.4];
  return slots[index] ?? 0;
}

function canonicalNormal(
  fromId: string,
  toId: string,
  fromPt: [number, number],
  toPt: [number, number]
): [number, number] {
  const [p1, p2] = fromId < toId ? [fromPt, toPt] : [toPt, fromPt];
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const len = Math.hypot(dx, dy) || 1;
  return [-dy / len, dx / len];
}

export function renderRouteMinimap(
  canvas: HTMLCanvasElement,
  level: LevelSpec,
  summary: Pick<FinishSummary, 'playerPath' | 'autoPath' | 'optimalPath'>
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = Math.max(canvas.clientWidth || 480, 260);
  const h = Math.max(canvas.clientHeight || 185, 140);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Dark neon-noir background
  ctx.fillStyle = '#0b101d';
  ctx.fillRect(0, 0, w, h);

  // Subtle backdrop grid
  ctx.strokeStyle = 'rgba(110, 140, 195, 0.08)';
  ctx.lineWidth = 1;
  const gridStep = 28;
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

  if (level.nodes.length === 0) return;

  const nodeMap: Map<string, RoadNode> = getNodeMap(level);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of level.nodes) {
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y);
  }

  const padX = 28;
  const padY = 24;
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);
  const scale = Math.min((w - padX * 2) / spanX, (h - padY * 2) / spanY);
  const offsetX = (w - spanX * scale) * 0.5 - minX * scale;
  const offsetY = (h - spanY * scale) * 0.5 - minY * scale;

  const toCanvas = (node: RoadNode): [number, number] => [
    node.x * scale + offsetX,
    node.y * scale + offsetY
  ];

  // 1. Draw full road network skeleton
  ctx.save();
  ctx.lineCap = 'round';
  for (const edge of level.edges) {
    const a = nodeMap.get(edge.from);
    const b = nodeMap.get(edge.to);
    if (!a || !b) continue;
    const [ax, ay] = toCanvas(a);
    const [bx, by] = toCanvas(b);

    ctx.strokeStyle = 'rgba(26, 36, 58, 0.95)';
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(130, 158, 205, 0.28)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }
  ctx.restore();

  // 2. Draw subtle intersection dots
  for (const node of level.nodes) {
    if (node.id === level.originId || node.id === level.destinationId) continue;
    const [nx, ny] = toCanvas(node);
    ctx.fillStyle = 'rgba(147, 164, 200, 0.42)';
    ctx.beginPath();
    ctx.arc(nx, ny, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. Draw the three route polylines with lateral offsets on shared segments
  const routes: Array<{ style: RouteStyle; path: string[] }> = [
    { style: ROUTE_STYLES[0], path: summary.optimalPath },
    { style: ROUTE_STYLES[1], path: summary.autoPath },
    { style: ROUTE_STYLES[2], path: summary.playerPath }
  ];

  const edgeRoutes = collectEdgeRoutes(
    routes.map((r) => ({ id: r.style.id, path: r.path }))
  );

  for (const { style, path } of routes) {
    if (path.length < 2) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.lineWidth;
    ctx.shadowColor = style.glow;
    ctx.shadowBlur = 5;
    ctx.setLineDash(style.dash);

    for (let i = 0; i < path.length - 1; i++) {
      const fromId = path[i];
      const toId = path[i + 1];
      const a = nodeMap.get(fromId);
      const b = nodeMap.get(toId);
      if (!a || !b || fromId === toId) continue;

      const pA = toCanvas(a);
      const pB = toCanvas(b);
      const key = undirectedEdgeKey(fromId, toId);
      const occupants = edgeRoutes.get(key) ?? [style.id];
      const idx = occupants.indexOf(style.id);
      const shift = computeLateralOffset(idx === -1 ? 0 : idx, occupants.length);
      const [nx, ny] = canonicalNormal(fromId, toId, pA, pB);

      ctx.beginPath();
      ctx.moveTo(pA[0] + nx * shift, pA[1] + ny * shift);
      ctx.lineTo(pB[0] + nx * shift, pB[1] + ny * shift);
      ctx.stroke();
    }

    ctx.setLineDash([]);
    ctx.restore();
  }

  // 4. Draw origin & destination markers on top
  const originNode = nodeMap.get(level.originId);
  const destNode = nodeMap.get(level.destinationId);

  if (originNode) {
    const [ox, oy] = toCanvas(originNode);
    ctx.save();
    ctx.fillStyle = '#38e8ff';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ox, oy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ccf7ff';
    ctx.font = '700 10px "Segoe UI", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('起', ox, oy - 8);
    ctx.restore();
  }

  if (destNode) {
    const [dx, dy] = toCanvas(destNode);
    ctx.save();
    ctx.fillStyle = '#ffd43b';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(dx, dy, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fff0b3';
    ctx.font = '700 10px "Segoe UI", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('终', dx, dy - 8);
    ctx.restore();
  }
}
