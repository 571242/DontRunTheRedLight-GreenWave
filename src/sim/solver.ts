import {
  CONDITION_SPECS,
  VEHICLE_PHYSICS,
  edgeLengthMeters,
  getNodeMap,
  getOutgoingEdges,
  simulateEdgeTraversal
} from './physics';
import type {
  LevelBalanceReport,
  LevelSpec,
  RivalArchetype,
  RoadEdge,
  RoadNode,
  RouteSimulationResult
} from './types';

export interface RivalArchetypeMeta {
  id: RivalArchetype;
  label: string;
  description: string;
}

export const RIVAL_ARCHETYPE_META: Record<RivalArchetype, RivalArchetypeMeta> = {
  gps_shortest: {
    id: 'gps_shortest',
    label: 'GPS 最短路',
    description: '仅按几何最短路导航，忽略拥堵与红灯'
  },
  static_speed: {
    id: 'static_speed',
    label: '限速绕堵型',
    description: '按道路静态限速规划，主动避开拥堵与施工'
  },
  signal_avg: {
    id: 'signal_avg',
    label: '灯时均摊型',
    description: '综合静态限速与红灯平均等待时间规划'
  },
  adaptive_cautious: {
    id: 'adaptive_cautious',
    label: '潮汐保守型',
    description: '综合限速、红灯均摊与潮汐拥堵风险谨慎选路'
  }
};

export function getRivalArchetype(level: LevelSpec): RivalArchetype {
  return level.rivalArchetype ?? 'gps_shortest';
}

export function getRivalArchetypeMeta(levelOrArchetype: LevelSpec | RivalArchetype): RivalArchetypeMeta {
  const archetype = typeof levelOrArchetype === 'string' ? levelOrArchetype : getRivalArchetype(levelOrArchetype);
  return RIVAL_ARCHETYPE_META[archetype];
}

const rivalRunCache = new WeakMap<LevelSpec, RouteSimulationResult>();
const balanceReportCache = new WeakMap<LevelSpec, LevelBalanceReport>();

const TIME_BUCKET_SEC = 0.25;
const SPEED_BUCKET_MPS = 1.0;
const MAX_ASTAR_EXPANSIONS = 100_000;

interface AdjacencyEntry {
  edge: RoadEdge;
  toNodeId: string;
}

interface AStarSearchState {
  nodeId: string;
  smartCoast: boolean;
  t: number;
  speed: number;
  f: number;
  path: string[];
  bucketKey: string;
}

class MinHeap<T> {
  private readonly items: T[] = [];
  private readonly compare: (a: T, b: T) => number;

  constructor(compare: (a: T, b: T) => number) {
    this.compare = compare;
  }

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    this.items.push(item);
    this.siftUp(this.items.length - 1);
  }

  pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(index: number): void {
    let idx = index;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.compare(this.items[idx], this.items[parent]) >= 0) break;
      const tmp = this.items[idx];
      this.items[idx] = this.items[parent];
      this.items[parent] = tmp;
      idx = parent;
    }
  }

  private siftDown(index: number): void {
    let idx = index;
    const len = this.items.length;
    while (true) {
      const left = idx * 2 + 1;
      const right = left + 1;
      let smallest = idx;
      if (left < len && this.compare(this.items[left], this.items[smallest]) < 0) {
        smallest = left;
      }
      if (right < len && this.compare(this.items[right], this.items[smallest]) < 0) {
        smallest = right;
      }
      if (smallest === idx) break;
      const tmp = this.items[idx];
      this.items[idx] = this.items[smallest];
      this.items[smallest] = tmp;
      idx = smallest;
    }
  }
}

function buildAdjacencyList(level: LevelSpec): Map<string, AdjacencyEntry[]> {
  const adj = new Map<string, AdjacencyEntry[]>();
  for (const node of level.nodes) {
    adj.set(node.id, []);
  }
  for (const edge of level.edges) {
    let fromList = adj.get(edge.from);
    if (!fromList) {
      fromList = [];
      adj.set(edge.from, fromList);
    }
    fromList.push({ edge, toNodeId: edge.to });

    if (edge.bidirectional !== false) {
      let toList = adj.get(edge.to);
      if (!toList) {
        toList = [];
        adj.set(edge.to, toList);
      }
      toList.push({ edge, toNodeId: edge.from });
    }
  }
  return adj;
}

function makeDominanceBucketKey(nodeId: string, smartCoast: boolean, t: number, speed: number): string {
  return `${nodeId}|${smartCoast ? 1 : 0}|${Math.floor(t / TIME_BUCKET_SEC)}|${Math.floor(speed / SPEED_BUCKET_MPS)}`;
}

function unreachableRun(): RouteSimulationResult {
  return {
    nodeIds: [],
    totalTimeSec: Infinity,
    totalDistanceM: Infinity,
    redStops: 99,
    greenWaves: 0,
    stopPenaltySec: 999,
    timeline: []
  };
}

function findEdgeBetween(level: LevelSpec, fromId: string, toId: string): RoadEdge | undefined {
  for (const edge of level.edges) {
    if (edge.from === fromId && edge.to === toId) return edge;
    if (edge.bidirectional !== false && edge.to === fromId && edge.from === toId) return edge;
  }
  return undefined;
}

export function simulatePath(
  level: LevelSpec,
  nodeIds: string[],
  opts: { speedFactor?: number; smartCoast?: boolean; recordSamples?: boolean } = {}
): RouteSimulationResult {
  const nodes = getNodeMap(level);
  let t = 0;
  let speed = 0;
  let totalDistanceM = 0;
  let redStops = 0;
  let greenWaves = 0;
  let stopPenaltySec = 0;
  const timeline: RouteSimulationResult['timeline'] = [];

  for (let i = 0; i < nodeIds.length - 1; i++) {
    const a = nodes.get(nodeIds[i]);
    const b = nodes.get(nodeIds[i + 1]);
    const edge = findEdgeBetween(level, nodeIds[i], nodeIds[i + 1]);
    if (!a || !b || !edge) {
      return {
        nodeIds,
        totalTimeSec: Infinity,
        totalDistanceM: Infinity,
        redStops: 99,
        greenWaves: 0,
        stopPenaltySec: 999,
        timeline: []
      };
    }

    totalDistanceM += edgeLengthMeters(a, b);
    const out = simulateEdgeTraversal(a, b, edge, t, speed, opts);
    t = out.exitTimeSec;
    speed = out.exitSpeedMps;
    if (out.stoppedAtRed) redStops++;
    if (out.greenWave) greenWaves++;
    stopPenaltySec += out.stopPenaltySec;
    if (opts.recordSamples) {
      for (const s of out.samples) {
        timeline.push(s);
      }
    }
  }

  return {
    nodeIds: [...nodeIds],
    useCoast: Boolean(opts.smartCoast),
    totalTimeSec: Number(t.toFixed(2)),
    totalDistanceM: Math.round(totalDistanceM),
    redStops,
    greenWaves,
    stopPenaltySec: Number(stopPenaltySec.toFixed(2)),
    timeline
  };
}

/** Pure shortest-distance path (what naive GPS / AutoCab chooses) */
export function findShortestDistancePath(level: LevelSpec): string[] {
  const nodes = getNodeMap(level);
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const unvisited = new Set(level.nodes.map((n) => n.id));
  dist.set(level.originId, 0);

  while (unvisited.size > 0) {
    let bestId: string | null = null;
    let bestDist = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Infinity;
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    }
    if (!bestId || bestDist === Infinity) break;
    unvisited.delete(bestId);
    if (bestId === level.destinationId) break;

    const a = nodes.get(bestId)!;
    for (const { toNodeId } of getOutgoingEdges(level, bestId)) {
      if (!unvisited.has(toNodeId)) continue;
      const b = nodes.get(toNodeId);
      if (!b) continue;
      const alt = bestDist + edgeLengthMeters(a, b);
      if (alt < (dist.get(toNodeId) ?? Infinity)) {
        dist.set(toNodeId, alt);
        prev.set(toNodeId, bestId);
      }
    }
  }

  if (!prev.has(level.destinationId) && level.originId !== level.destinationId) {
    return [];
  }
  const path: string[] = [];
  let cur: string | undefined = level.destinationId;
  while (cur) {
    path.unshift(cur);
    if (cur === level.originId) break;
    cur = prev.get(cur);
  }
  return path[0] === level.originId ? path : [];
}

function findWeightedPath(
  level: LevelSpec,
  edgeWeight: (fromNode: RoadNode, toNode: RoadNode, edge: RoadEdge) => number
): string[] {
  const nodes = getNodeMap(level);
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const unvisited = new Set(level.nodes.map((n) => n.id));
  dist.set(level.originId, 0);

  while (unvisited.size > 0) {
    let bestId: string | null = null;
    let bestDist = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Infinity;
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    }
    if (!bestId || bestDist === Infinity) break;
    unvisited.delete(bestId);
    if (bestId === level.destinationId) break;

    const a = nodes.get(bestId)!;
    for (const { edge, toNodeId } of getOutgoingEdges(level, bestId)) {
      if (!unvisited.has(toNodeId)) continue;
      const b = nodes.get(toNodeId);
      if (!b) continue;
      const alt = bestDist + edgeWeight(a, b, edge);
      if (alt < (dist.get(toNodeId) ?? Infinity)) {
        dist.set(toNodeId, alt);
        prev.set(toNodeId, bestId);
      }
    }
  }

  if (!prev.has(level.destinationId) && level.originId !== level.destinationId) {
    return [];
  }
  const path: string[] = [];
  let cur: string | undefined = level.destinationId;
  while (cur) {
    path.unshift(cur);
    if (cur === level.originId) break;
    cur = prev.get(cur);
  }
  return path[0] === level.originId ? path : [];
}

function staticSpeedTravelSec(a: RoadNode, b: RoadNode, edge: RoadEdge): number {
  const staticSpeed = edge.speedLimit ?? CONDITION_SPECS[edge.condition].defaultSpeedMps;
  return edgeLengthMeters(a, b) / Math.max(staticSpeed, 0.1);
}

function expectedSignalWaitSec(toNode: RoadNode): number {
  const signal = toNode.signal;
  if (!signal) return 0;
  const cycleSec = signal.greenSec + signal.redSec;
  if (cycleSec <= 0) return 0;
  const redRatio = signal.redSec / cycleSec;
  return (signal.redSec * signal.redSec) / (2 * cycleSec) + VEHICLE_PHYSICS.stopLaunchDelaySec * redRatio;
}

function dynamicJamPenaltySec(a: RoadNode, b: RoadNode, edge: RoadEdge, baseTravelSec: number): number {
  const jam = edge.dynamicJam;
  if (!jam || jam.periodSec <= 0) return 0;
  const jamDuty = Math.min(1, Math.max(0, jam.jamDurationSec / jam.periodSec));
  const congestedTravelSec = edgeLengthMeters(a, b) / CONDITION_SPECS.congested.defaultSpeedMps;
  const extraJamSec = Math.max(0, congestedTravelSec - baseTravelSec);
  return Math.min(extraJamSec, extraJamSec * jamDuty * 1.25);
}

export function findRivalPath(level: LevelSpec, archetype: RivalArchetype = getRivalArchetype(level)): string[] {
  switch (archetype) {
    case 'gps_shortest':
      return findShortestDistancePath(level);
    case 'static_speed':
      return findWeightedPath(level, (a, b, edge) => staticSpeedTravelSec(a, b, edge));
    case 'signal_avg':
      return findWeightedPath(
        level,
        (a, b, edge) => staticSpeedTravelSec(a, b, edge) + expectedSignalWaitSec(b)
      );
    case 'adaptive_cautious':
      return findWeightedPath(level, (a, b, edge) => {
        const baseSec = staticSpeedTravelSec(a, b, edge);
        return baseSec + expectedSignalWaitSec(b) + dynamicJamPenaltySec(a, b, edge, baseSec);
      });
  }
}

export function computeAutonomousRivalRun(level: LevelSpec): RouteSimulationResult {
  const cached = rivalRunCache.get(level);
  if (cached) return cached;

  const path = findRivalPath(level, getRivalArchetype(level));
  const result = simulatePath(level, path, {
    speedFactor: VEHICLE_PHYSICS.autoCabSpeedFactor,
    smartCoast: false,
    recordSamples: true
  });
  rivalRunCache.set(level, result);
  return result;
}

/**
 * Time-dependent label-setting A* search with exact incremental edge physics + signal timing
 * to find the fastest human-feasible route (testing both aggressive and smart-coast driving).
 */
export function findOptimalHumanRun(level: LevelSpec): RouteSimulationResult {
  const nodeMap = getNodeMap(level);
  const originNode = nodeMap.get(level.originId);
  const destNode = nodeMap.get(level.destinationId);
  if (!originNode || !destNode) {
    return unreachableRun();
  }

  const adjacency = buildAdjacencyList(level);
  const maxNodes = level.nodes.length;

  let maxEdgeSpeed = 1;
  for (const edge of level.edges) {
    const edgeSpeed = edge.speedLimit ?? CONDITION_SPECS[edge.condition].defaultSpeedMps;
    if (edgeSpeed > maxEdgeSpeed) {
      maxEdgeSpeed = edgeSpeed;
    }
  }

  const heuristic = (node: RoadNode): number => edgeLengthMeters(node, destNode) / maxEdgeSpeed;

  const heap = new MinHeap<AStarSearchState>((a, b) => a.f - b.f || a.t - b.t);
  const bestTimeByBucket = new Map<string, number>();

  for (const smartCoast of [false, true]) {
    const bucketKey = makeDominanceBucketKey(level.originId, smartCoast, 0, 0);
    bestTimeByBucket.set(bucketKey, 0);
    heap.push({
      nodeId: level.originId,
      smartCoast,
      t: 0,
      speed: 0,
      f: heuristic(originNode),
      path: [level.originId],
      bucketKey
    });
  }

  let expansions = 0;

  while (heap.size > 0 && expansions < MAX_ASTAR_EXPANSIONS) {
    const cur = heap.pop()!;
    const bucketBest = bestTimeByBucket.get(cur.bucketKey);
    if (bucketBest !== undefined && cur.t > bucketBest) {
      continue;
    }

    if (cur.nodeId === level.destinationId) {
      return simulatePath(level, cur.path, {
        speedFactor: 1.0,
        smartCoast: cur.smartCoast,
        recordSamples: false
      });
    }

    if (cur.path.length >= maxNodes) {
      continue;
    }

    expansions++;
    const curNode = nodeMap.get(cur.nodeId);
    if (!curNode) continue;

    const outgoing = adjacency.get(cur.nodeId);
    if (!outgoing) continue;

    for (const { edge, toNodeId } of outgoing) {
      if (cur.path.includes(toNodeId)) continue;
      const nextNode = nodeMap.get(toNodeId);
      if (!nextNode) continue;

      const step = simulateEdgeTraversal(curNode, nextNode, edge, cur.t, cur.speed, {
        speedFactor: 1.0,
        smartCoast: cur.smartCoast,
        recordSamples: false
      });
      const nextT = step.exitTimeSec;
      const nextSpeed = step.exitSpeedMps;
      const nextBucketKey = makeDominanceBucketKey(toNodeId, cur.smartCoast, nextT, nextSpeed);
      const prevBest = bestTimeByBucket.get(nextBucketKey);
      if (prevBest !== undefined && nextT >= prevBest) {
        continue;
      }

      bestTimeByBucket.set(nextBucketKey, nextT);
      heap.push({
        nodeId: toNodeId,
        smartCoast: cur.smartCoast,
        t: nextT,
        speed: nextSpeed,
        f: nextT + heuristic(nextNode),
        path: [...cur.path, toNodeId],
        bucketKey: nextBucketKey
      });
    }
  }

  return unreachableRun();
}

/**
 * Anti-Mediocrity Mathematical Balance Gate:
 * Ensures every level is genuinely beatable AND rewards tactical route planning / green-wave timing
 * rather than letting players win effortlessly by holding straight.
 */
export function evaluateLevelBalance(level: LevelSpec): LevelBalanceReport {
  const cached = balanceReportCache.get(level);
  if (cached) return cached;

  const reasons: string[] = [];
  const naivePath = findShortestDistancePath(level);
  const connected = naivePath.length >= 2;
  if (!connected) {
    reasons.push('Origin cannot reach Destination');
  }

  // Validate signals
  for (const node of level.nodes) {
    if (node.signal && (node.signal.greenSec <= 0 || node.signal.redSec <= 0)) {
      reasons.push(`Invalid signal timing on node ${node.id}`);
    }
  }

  const naiveRun = connected ? simulatePath(level, naivePath, { speedFactor: 1.0, smartCoast: false }) : null;
  const autoRun = connected ? computeAutonomousRivalRun(level) : null;
  const optRun = connected ? findOptimalHumanRun(level) : null;

  const tNaive = naiveRun?.totalTimeSec ?? Infinity;
  const tAuto = autoRun?.totalTimeSec ?? Infinity;
  const tOpt = optRun?.totalTimeSec ?? Infinity;

  const beatAutoMarginPct = Number.isFinite(tAuto) && tAuto > 0 ? ((tAuto - tOpt) / tAuto) * 100 : -100;
  const detourGainPct = Number.isFinite(tNaive) && tNaive > 0 ? ((tNaive - tOpt) / tNaive) * 100 : -100;
  const optimalPath = optRun?.nodeIds ?? [];
  const hasDistinctOptimalDetour = optimalPath.join('>') !== naivePath.join('>');

  if (beatAutoMarginPct < 5.0) {
    reasons.push(`Optimal route beats AutoCab by only ${beatAutoMarginPct.toFixed(1)}% (need >= 5.0%)`);
  }
  if (detourGainPct < 6.0) {
    reasons.push(`Tactical routing / green-wave saves only ${detourGainPct.toFixed(1)}% vs naive shortest path (need >= 6.0%)`);
  }
  if (!hasDistinctOptimalDetour && detourGainPct < 10.0) {
    reasons.push('Optimal path equals naive shortest path without major green-wave coasting payoff');
  }

  const report: LevelBalanceReport = {
    levelId: level.id,
    connected,
    tOpt,
    tAuto,
    tNaive,
    beatAutoMarginPct: Number(beatAutoMarginPct.toFixed(1)),
    detourGainPct: Number(detourGainPct.toFixed(1)),
    optimalPath,
    optimalUseCoast: Boolean(optRun?.useCoast),
    naivePath,
    autoPath: autoRun?.nodeIds ?? [],
    hasDistinctOptimalDetour,
    reasons,
    passed: reasons.length === 0
  };
  balanceReportCache.set(level, report);
  return report;
}
