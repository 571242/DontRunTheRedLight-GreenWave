import type { LevelSpec, RoadCondition, RoadEdge, RoadNode, TrafficSignal } from './types';

export interface ConditionVisualSpec {
  label: string;
  defaultSpeedMps: number;
  color: string;
  widthPx: number;
  dashPattern: number[];
  centerLine?: boolean;
}

export const CONDITION_SPECS: Record<RoadCondition, ConditionVisualSpec> = {
  express: {
    label: '高架绿波道',
    defaultSpeedMps: 22.0,
    color: '#38e8ff',
    widthPx: 9,
    dashPattern: [],
    centerLine: true
  },
  normal: {
    label: '常规主干道',
    defaultSpeedMps: 16.0,
    color: '#7c8db5',
    widthPx: 7,
    dashPattern: []
  },
  narrow: {
    label: '老城窄巷',
    defaultSpeedMps: 10.5,
    color: '#e5b869',
    widthPx: 5,
    dashPattern: [6, 5]
  },
  construction: {
    label: '道路施工',
    defaultSpeedMps: 7.2,
    color: '#ff8b3d',
    widthPx: 7,
    dashPattern: [14, 8]
  },
  congested: {
    label: '重度拥堵',
    defaultSpeedMps: 5.2,
    color: '#ff4d6d',
    widthPx: 8,
    dashPattern: [3, 4]
  }
};

export const VEHICLE_PHYSICS = {
  maxAccelMps2: 5.8,
  comfortDecelMps2: 11.5,
  coastDecelMps2: 3.0,
  stopLaunchDelaySec: 0.8,
  minCruiseSpeedMps: 4.5,
  autoCabSpeedFactor: 0.94
} as const;

export interface SignalState {
  isGreen: boolean;
  phaseRemainingSec: number;
  timeUntilGreenSec: number;
  cycleSec: number;
}

export function getSignalState(signal: TrafficSignal, timeSec: number): SignalState {
  const cycleSec = signal.greenSec + signal.redSec;
  const raw = ((timeSec + signal.offsetSec) % cycleSec + cycleSec) % cycleSec;
  if (raw < signal.greenSec) {
    return {
      isGreen: true,
      phaseRemainingSec: signal.greenSec - raw,
      timeUntilGreenSec: 0,
      cycleSec
    };
  }
  const rem = cycleSec - raw;
  return {
    isGreen: false,
    phaseRemainingSec: rem,
    timeUntilGreenSec: rem,
    cycleSec
  };
}

export function isEdgeDynamicallyJammed(edge: RoadEdge, timeSec: number): boolean {
  if (!edge.dynamicJam) return false;
  const { periodSec, jamDurationSec, offsetSec } = edge.dynamicJam;
  const phase = ((timeSec + offsetSec) % periodSec + periodSec) % periodSec;
  return phase < jamDurationSec;
}

export function getEffectiveCondition(edge: RoadEdge, timeSec: number): RoadCondition {
  if (isEdgeDynamicallyJammed(edge, timeSec)) return 'congested';
  return edge.condition;
}

export function getEffectiveSpeedLimit(edge: RoadEdge, timeSec: number): number {
  const cond = getEffectiveCondition(edge, timeSec);
  if (cond === 'congested' && edge.condition !== 'congested') {
    return CONDITION_SPECS.congested.defaultSpeedMps;
  }
  return edge.speedLimit ?? CONDITION_SPECS[cond].defaultSpeedMps;
}

export function edgeLengthMeters(a: RoadNode, b: RoadNode): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function getNodeMap(level: LevelSpec): Map<string, RoadNode> {
  return new Map(level.nodes.map((n) => [n.id, n]));
}

export function getOutgoingEdges(level: LevelSpec, nodeId: string): Array<{ edge: RoadEdge; toNodeId: string }> {
  const result: Array<{ edge: RoadEdge; toNodeId: string }> = [];
  for (const edge of level.edges) {
    if (edge.from === nodeId) {
      result.push({ edge, toNodeId: edge.to });
    } else if (edge.bidirectional !== false && edge.to === nodeId) {
      result.push({ edge, toNodeId: edge.from });
    }
  }
  return result;
}

export interface EdgeTraversalOutcome {
  exitTimeSec: number;
  exitSpeedMps: number;
  stoppedAtRed: boolean;
  greenWave: boolean;
  stopPenaltySec: number;
  samples: Array<{ t: number; x: number; y: number; speed: number }>;
}

export interface SegmentStepState {
  t: number;
  pos: number;
  speed: number;
  waitingAtRed: boolean;
  launchDelayRemaining: number;
  stopPenaltySec: number;
  stoppedAtRed: boolean;
}

export interface SegmentStepEvents {
  justStoppedAtRed: boolean;
  arrived: boolean;
  greenWave: boolean;
}

/**
 * Single source-of-truth deterministic vehicle step shared by live gameplay,
 * AutoCab rival, optimal solver, and headless replay verification.
 */
export function stepSegmentPhysics(
  state: SegmentStepState,
  edge: RoadEdge,
  toNode: RoadNode,
  dist: number,
  dt: number,
  opts: { speedFactor?: number; coastHeld?: boolean } = {}
): SegmentStepEvents {
  const speedFactor = opts.speedFactor ?? 1.0;
  const coastHeld = opts.coastHeld ?? false;
  let justStoppedAtRed = false;

  state.t += dt;

  if (state.launchDelayRemaining > 0) {
    state.launchDelayRemaining = Math.max(0, state.launchDelayRemaining - dt);
    state.stopPenaltySec += dt;
    state.speed = 0;
    return { justStoppedAtRed: false, arrived: false, greenWave: false };
  }

  const limit = getEffectiveSpeedLimit(edge, state.t) * speedFactor;
  const rem = dist - state.pos;
  let targetSpeed = coastHeld ? Math.max(VEHICLE_PHYSICS.minCruiseSpeedMps, limit * 0.45) : limit;

  if (toNode.signal) {
    const sig = getSignalState(toNode.signal, state.t);
    const stopDist = (state.speed * state.speed) / (2 * VEHICLE_PHYSICS.comfortDecelMps2) + 4.0;
    if (!sig.isGreen && rem <= stopDist) {
      targetSpeed = 0;
    }
  }

  if (state.speed < targetSpeed) {
    state.speed = Math.min(targetSpeed, state.speed + VEHICLE_PHYSICS.maxAccelMps2 * dt);
  } else if (state.speed > targetSpeed) {
    const decel = targetSpeed === 0 ? VEHICLE_PHYSICS.comfortDecelMps2 : VEHICLE_PHYSICS.coastDecelMps2;
    state.speed = Math.max(targetSpeed, state.speed - decel * dt);
  }

  state.pos += state.speed * dt;

  // Enforce red-light stop zone right before intersection (covers both full stop at stop line and creeping to line)
  if (toNode.signal && (state.pos >= dist - 2.5 || (dist - state.pos <= 5.0 && state.speed <= 0.35))) {
    const sig = getSignalState(toNode.signal, state.t);
    if (!sig.isGreen) {
      if (!state.waitingAtRed) {
        state.waitingAtRed = true;
        state.stoppedAtRed = true;
        justStoppedAtRed = true;
      }
      state.speed = 0;
      if (state.pos > dist - 2.5) {
        state.pos = Math.max(0, dist - 2.5);
      }
      state.stopPenaltySec += dt;
      return { justStoppedAtRed, arrived: false, greenWave: false };
    } else if (state.waitingAtRed) {
      state.waitingAtRed = false;
      state.launchDelayRemaining = VEHICLE_PHYSICS.stopLaunchDelaySec;
      state.speed = 0;
      return { justStoppedAtRed: false, arrived: false, greenWave: false };
    }
  }

  if (state.pos >= dist) {
    state.pos = dist;
    const greenWave = Boolean(toNode.signal) && !state.stoppedAtRed && state.speed >= 7.0;
    return { justStoppedAtRed, arrived: true, greenWave };
  }

  return { justStoppedAtRed, arrived: false, greenWave: false };
}

/**
 * Deterministic physics integrator for traversing one directed road segment.
 * Uses the exact same stepSegmentPhysics() kernel as live player driving.
 */
export function simulateEdgeTraversal(
  fromNode: RoadNode,
  toNode: RoadNode,
  edge: RoadEdge,
  entryTimeSec: number,
  entrySpeedMps: number,
  opts: { speedFactor?: number; smartCoast?: boolean; recordSamples?: boolean } = {}
): EdgeTraversalOutcome {
  const dist = edgeLengthMeters(fromNode, toNode);
  const speedFactor = opts.speedFactor ?? 1.0;
  const coastHeld = opts.smartCoast ?? false;
  const recordSamples = opts.recordSamples ?? false;

  const dt = 0.05;
  const state: SegmentStepState = {
    t: entryTimeSec,
    pos: 0,
    speed: entrySpeedMps,
    waitingAtRed: false,
    launchDelayRemaining: 0,
    stopPenaltySec: 0,
    stoppedAtRed: false
  };
  const samples: Array<{ t: number; x: number; y: number; speed: number }> = [];

  if (recordSamples) {
    samples.push({ t: state.t, x: fromNode.x, y: fromNode.y, speed: state.speed });
  }

  let sampleAcc = 0;
  let guard = 0;
  let greenWave = false;
  let arrived = false;
  while (guard < 6000) {
    guard++;
    const ev = stepSegmentPhysics(state, edge, toNode, dist, dt, { speedFactor, coastHeld });
    if (recordSamples) {
      sampleAcc += dt;
      if (sampleAcc >= 0.25 || ev.arrived) {
        sampleAcc = 0;
        const ratio = Math.min(1, state.pos / Math.max(dist, 0.001));
        samples.push({
          t: state.t,
          x: fromNode.x + (toNode.x - fromNode.x) * ratio,
          y: fromNode.y + (toNode.y - fromNode.y) * ratio,
          speed: state.speed
        });
      }
    }
    if (ev.arrived) {
      arrived = true;
      greenWave = ev.greenWave;
      break;
    }
  }

  if (!arrived) {
    throw new Error(`Segment traversal ${fromNode.id}->${toNode.id} did not finish within step budget`);
  }

  return {
    exitTimeSec: state.t,
    exitSpeedMps: state.speed,
    stoppedAtRed: state.stoppedAtRed,
    greenWave,
    stopPenaltySec: state.stopPenaltySec,
    samples
  };
}
