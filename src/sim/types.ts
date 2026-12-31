export type RoadCondition = 'express' | 'normal' | 'narrow' | 'construction' | 'congested';

export type RivalArchetype = 'gps_shortest' | 'static_speed' | 'signal_avg' | 'adaptive_cautious';

export interface TrafficSignal {
  greenSec: number;
  redSec: number;
  offsetSec: number;
  kind?: 'normal' | 'long_red';
}

export interface DynamicJamSpec {
  periodSec: number;
  jamDurationSec: number;
  offsetSec: number;
}

export interface RoadNode {
  id: string;
  x: number;
  y: number;
  label?: string;
  signal?: TrafficSignal;
}

export interface RoadEdge {
  id: string;
  from: string;
  to: string;
  condition: RoadCondition;
  speedLimit?: number;
  bidirectional?: boolean;
  dynamicJam?: DynamicJamSpec;
}

export interface LevelSpec {
  id: string;
  levelNumber: number;
  title: string;
  subtitle: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  /** null = full map visibility; number = visibility radius in meters around the taxi */
  visibilityRadiusM: number | null;
  /** How many seconds ahead traffic/signal forecast is shown inside visibility */
  predictHorizonSec: number;
  /** AutoCab rival routing archetype; defaults to 'gps_shortest' when omitted */
  rivalArchetype?: RivalArchetype;
  originId: string;
  destinationId: string;
  nodes: RoadNode[];
  edges: RoadEdge[];
  tips: string;
  designNotes: string;
}

export interface RouteSimulationResult {
  nodeIds: string[];
  useCoast?: boolean;
  totalTimeSec: number;
  totalDistanceM: number;
  redStops: number;
  greenWaves: number;
  stopPenaltySec: number;
  timeline: Array<{ t: number; x: number; y: number; speed: number; nodeId?: string }>;
}

export interface LevelBalanceReport {
  levelId: string;
  connected: boolean;
  tOpt: number;
  tAuto: number;
  tNaive: number;
  beatAutoMarginPct: number;
  detourGainPct: number;
  optimalPath: string[];
  optimalUseCoast: boolean;
  naivePath: string[];
  autoPath: string[];
  hasDistinctOptimalDetour: boolean;
  reasons: string[];
  passed: boolean;
}
