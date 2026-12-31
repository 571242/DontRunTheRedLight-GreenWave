import type { LevelSpec } from '../sim/types';

const level10: LevelSpec = {
  id: 'l10_storm_grid_double_switch',
  levelNumber: 10,
  title: 'Lv.10 暴雨立交网 · 跨廊突围',
  subtitle: '130m 极夜暴雨雷达 + 18 节点大型都市路网！起点对称盲开，南廊中段爆发周期潮汐拥堵，借中央飞跨立交强切北高架绿波夺冠！',
  difficulty: 5,
  visibilityRadiusM: 130,
  predictHorizonSec: 3,
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 55, y: 280, label: '起点·暴雨总站' },
    // Center naive shortest spine (shortest distance, storm congestion & long reds)
    { id: 'c1', x: 200, y: 280, label: '积水西口', signal: { greenSec: 4.5, redSec: 15.5, offsetSec: 5, kind: 'long_red' } },
    { id: 'c2', x: 365, y: 280, label: '中环长红', signal: { greenSec: 4.5, redSec: 15.5, offsetSec: 9, kind: 'long_red' } },
    { id: 'c3', x: 535, y: 280, label: '隧道施工口', signal: { greenSec: 4.5, redSec: 15.5, offsetSec: 6, kind: 'long_red' } },
    { id: 'c4', x: 700, y: 280, label: '老城积水带', signal: { greenSec: 5, redSec: 15, offsetSec: 10, kind: 'long_red' } },
    { id: 'c5', x: 825, y: 280, label: '东站瓶颈', signal: { greenSec: 5, redSec: 14, offsetSec: 4, kind: 'long_red' } },

    // North corridor (blocked west opening, wide-open east express green wave)
    { id: 'n1', x: 180, y: 190, label: '北环西口', signal: { greenSec: 5.5, redSec: 12.5, offsetSec: 6 } },
    { id: 'n2', x: 345, y: 115, label: '北环潮汐口', signal: { greenSec: 4.5, redSec: 15.5, offsetSec: 8, kind: 'long_red' } },
    { id: 'n3', x: 535, y: 110, label: '北高架绿波西', signal: { greenSec: 14, redSec: 4, offsetSec: 11 } },
    { id: 'n4', x: 720, y: 125, label: '北高架绿波东', signal: { greenSec: 14, redSec: 4, offsetSec: 3 } },
    { id: 'n5', x: 845, y: 185, label: '空港快匝', signal: { greenSec: 14, redSec: 4, offsetSec: 13 } },

    // South corridor (fast west expressway, then mid-corridor tidal jam & long red trap)
    { id: 's1', x: 180, y: 370, label: '南环西口', signal: { greenSec: 14, redSec: 4, offsetSec: 0 } },
    { id: 's2', x: 345, y: 445, label: '南高架西段', signal: { greenSec: 14, redSec: 4, offsetSec: 10 } },
    { id: 's3', x: 535, y: 450, label: '南廊潮汐陷阱', signal: { greenSec: 4, redSec: 16, offsetSec: 5, kind: 'long_red' } },
    { id: 's4', x: 720, y: 435, label: '南高架东段', signal: { greenSec: 8, redSec: 10, offsetSec: 2 } },

    // Cross-corridor elevated interchange hubs
    { id: 'x1', x: 440, y: 275, label: '飞跨立交西', signal: { greenSec: 14, redSec: 4, offsetSec: 2 } },
    { id: 'x2', x: 630, y: 275, label: '飞跨立交东', signal: { greenSec: 10, redSec: 8, offsetSec: 6 } },

    { id: 'dest', x: 935, y: 280, label: '终点·国际航站楼' }
  ],
  edges: [
    // Symmetrical opening edges at start (all identical normal roads — zero start-line telegraphing)
    { id: 'e_o_n1', from: 'start', to: 'n1', condition: 'normal', bidirectional: false },
    { id: 'e_o_c1', from: 'start', to: 'c1', condition: 'normal', bidirectional: false },
    { id: 'e_o_s1', from: 'start', to: 's1', condition: 'normal', bidirectional: false },

    // Center naive shortest spine
    { id: 'e_c1_c2', from: 'c1', to: 'c2', condition: 'congested', bidirectional: false },
    { id: 'e_c2_c3', from: 'c2', to: 'c3', condition: 'construction', bidirectional: false },
    { id: 'e_c3_c4', from: 'c3', to: 'c4', condition: 'congested', bidirectional: false },
    { id: 'e_c4_c5', from: 'c4', to: 'c5', condition: 'construction', bidirectional: false },
    { id: 'e_c5_dest', from: 'c5', to: 'dest', condition: 'narrow', bidirectional: false },

    // North corridor (blocked west opening, wide-open express green wave east)
    {
      id: 'e_n1_n2',
      from: 'n1',
      to: 'n2',
      condition: 'construction',
      bidirectional: false,
      dynamicJam: { periodSec: 18, jamDurationSec: 10, offsetSec: 2 }
    },
    { id: 'e_n2_n3', from: 'n2', to: 'n3', condition: 'normal', bidirectional: false },
    { id: 'e_n3_n4', from: 'n3', to: 'n4', condition: 'express', bidirectional: false },
    { id: 'e_n4_n5', from: 'n4', to: 'n5', condition: 'express', bidirectional: false },
    { id: 'e_n5_dest', from: 'n5', to: 'dest', condition: 'express', bidirectional: false },

    // South corridor (fast west expressway, mid-corridor tidal jam trap)
    { id: 'e_s1_s2', from: 's1', to: 's2', condition: 'express', bidirectional: false },
    {
      id: 'e_s2_s3',
      from: 's2',
      to: 's3',
      condition: 'construction',
      bidirectional: false,
      dynamicJam: { periodSec: 18, jamDurationSec: 11, offsetSec: 0 }
    },
    { id: 'e_s3_s4', from: 's3', to: 's4', condition: 'normal', bidirectional: false },
    { id: 'e_s4_dest', from: 's4', to: 'dest', condition: 'normal', bidirectional: false },

    // Diagonal cross-artery corridor switch (South -> Elevated Hub x1 -> North expressway)
    { id: 'e_s2_x1', from: 's2', to: 'x1', condition: 'express', bidirectional: false },
    { id: 'e_x1_n3', from: 'x1', to: 'n3', condition: 'express', bidirectional: false },

    // Secondary cross links & bailout ramps
    { id: 'e_n2_x1', from: 'n2', to: 'x1', condition: 'narrow', bidirectional: false },
    { id: 'e_x1_c3', from: 'x1', to: 'c3', condition: 'narrow', bidirectional: false },
    { id: 'e_c2_x1', from: 'c2', to: 'x1', condition: 'narrow', bidirectional: false },
    { id: 'e_s3_x2', from: 's3', to: 'x2', condition: 'normal', bidirectional: false },
    { id: 'e_x2_n4', from: 'x2', to: 'n4', condition: 'normal', bidirectional: false },
    { id: 'e_x2_s4', from: 'x2', to: 's4', condition: 'narrow', bidirectional: false },
    { id: 'e_c3_x2', from: 'c3', to: 'x2', condition: 'narrow', bidirectional: false },
    { id: 'e_c4_n5', from: 'c4', to: 'n5', condition: 'narrow', bidirectional: false }
  ],
  tips: '130m 暴雨近光盲雾！起点三向全常规道无剧透；先走南高架提速，雷达扫出南廊潮汐拥堵后立即经飞跨立交西斜切北高架绿波，一路狂飙至航站楼！',
  designNotes: '18节点难度5暴雨迷雾大型路网：对称常规起跑，南廊中段设周期潮汐拥堵与长红陷阱，迫使玩家借助中央飞跨立交完成南切北的跨廊变道。'
};

export default level10;
