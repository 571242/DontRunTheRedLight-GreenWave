import type { LevelSpec, RoadCondition, RoadEdge, RoadNode, TrafficSignal } from './types';

export interface ConditionVisualSpec {
  label: string;
  defaultSpeedMps: number;
  color: string;
  widthPx: number;
  dashed?: boolean;
}

export const CONDITION_SPECS: Record<RoadCondition, ConditionVisualSpec> = {
  express: {
    label: '高架绿波道',
    defaultSpeedMps: 22.0,
    color: '#38e8ff',
    widthPx: 9
  },
  normal: {
    label: '常规主干道',
    defaultSpeedMps: 16.0,
    color: '#7c8db5',
    widthPx: 7
  },
  narrow: {
    label: '老城窄巷',
    defaultSpeedMps: 10.5,
    color: '#e5b869',
    widthPx: 5,
    dashed: true
  },
  construction: {
    label: '道路施工',
    defaultSpeedMps: 7.2,
    color: '#ff8b3d',
    widthPx: 7,
    dashed: true
  },
  congested: {
    label: '重度拥堵',
    defaultSpeedMps: 5.2,
    color: '#ff4d6d',
    widthPx: 8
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

/**
 * Deterministic physics integrator for traversing one directed road segment.
 * Models real acceleration from stop, speed-limit compliance, red-light stopping
 * + launch delay, and optional smart coasting to glide through a turning green light.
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
  const smartCoast = opts.smartCoast ?? false;
  const recordSamples = opts.recordSamples ?? false;

  const dt = 0.05;
  let t = entryTimeSec;
  let v = entrySpeedMps;
  let pos = 0;
  let stoppedAtRed = false;
  let stopPenaltySec = 0;
  const samples: Array<{ t: number; x: number; y: number; speed: number }> = [];

  if (recordSamples) {
    samples.push({ t, x: fromNode.x, y: fromNode.y, speed: v });
  }

  let sampleAcc = 0;
  let guard = 0;
  while (pos < dist && guard < 4000) {
    guard++;
    const limit = getEffectiveSpeedLimit(edge, t) * speedFactor;
    const rem = dist - pos;
    let targetSpeed = limit;

    if (toNode.signal) {
      const sig = getSignalState(toNode.signal, t);
      const stopDist = (v * v) / (2 * VEHICLE_PHYSICS.comfortDecelMps2) + 4.0;
      const etaAtCurrent = rem / Math.max(v, 3.0);

      if (!sig.isGreen) {
        if (smartCoast && sig.timeUntilGreenSec < etaAtCurrent + 2.8 && rem > 12) {
          // Gently modulate cruise speed so we glide into the intersection right as green starts
          const idealSpeed = rem / Math.max(sig.timeUntilGreenSec + 0.15, 0.25);
          targetSpeed = Math.min(limit, Math.max(VEHICLE_PHYSICS.minCruiseSpeedMps, idealSpeed));
        } else if (rem <= stopDist) {
          targetSpeed = 0;
        }
      } else if (sig.phaseRemainingSec < etaAtCurrent && rem <= stopDist + 8) {
        // Light will turn red before we clear it
        if (smartCoast && rem > 14) {
          targetSpeed = Math.min(limit, Math.max(VEHICLE_PHYSICS.minCruiseSpeedMps, rem / (sig.phaseRemainingSec + toNode.signal.redSec + 0.2)));
        } else if (rem <= stopDist) {
          targetSpeed = 0;
        }
      }
    }

    if (v < targetSpeed) {
      v = Math.min(targetSpeed, v + VEHICLE_PHYSICS.maxAccelMps2 * dt);
    } else if (v > targetSpeed) {
      const decel = targetSpeed === 0 ? VEHICLE_PHYSICS.comfortDecelMps2 : VEHICLE_PHYSICS.coastDecelMps2;
      v = Math.max(targetSpeed, v - decel * dt);
    }

    pos += v * dt;
    t += dt;

    // Stopped at red light right before intersection
    if (toNode.signal && pos >= dist - 2.5) {
      const sig = getSignalState(toNode.signal, t);
      if (!sig.isGreen) {
        stoppedAtRed = true;
        const waitSec = sig.timeUntilGreenSec + VEHICLE_PHYSICS.stopLaunchDelaySec;
        stopPenaltySec += waitSec + 2.2; // wait + launch + re-acceleration momentum loss
        t += waitSec;
        v = 0;
        pos = dist;
        if (recordSamples) {
          samples.push({ t, x: toNode.x, y: toNode.y, speed: 0 });
        }
        break;
      }
    }

    if (recordSamples) {
      sampleAcc += dt;
      if (sampleAcc >= 0.25 || pos >= dist) {
        sampleAcc = 0;
        const ratio = Math.min(1, pos / Math.max(dist, 0.001));
        samples.push({
          t,
          x: fromNode.x + (toNode.x - fromNode.x) * ratio,
          y: fromNode.y + (toNode.y - fromNode.y) * ratio,
          speed: v
        });
      }
    }
  }

  const greenWave = Boolean(toNode.signal) && !stoppedAtRed && v >= 7.5;
  return {
    exitTimeSec: t,
    exitSpeedMps: v,
    stoppedAtRed,
    greenWave,
    stopPenaltySec,
    samples
  };
}
