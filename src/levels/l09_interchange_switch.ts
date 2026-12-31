import type { LevelSpec } from '../sim/types';

const level09: LevelSpec = {
  id: 'l09_interchange_switch',
  levelNumber: 9,
  title: 'Lv.9 双廊立交 · 潮汐变道',
  subtitle: '145m 雷达迷雾下的 16 节点立体双廊：起点三路对称无剧透，北廊中段暗藏长红施工陷阱，需在立交枢纽果断斜切南廊吃满绿波！',
  difficulty: 4,
  visibilityRadiusM: 145,
  predictHorizonSec: 4,
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 60, y: 260, label: '起点·西站枢纽' },
    // Center naive shortest spine (shortest distance, brutal long-red & jam traps)
    { id: 'c1', x: 210, y: 260, label: '中轴西口', signal: { greenSec: 5, redSec: 15, offsetSec: 4, kind: 'long_red' } },
    { id: 'c2', x: 360, y: 260, label: '中轴堵点', signal: { greenSec: 4.5, redSec: 15.5, offsetSec: 8, kind: 'long_red' } },
    { id: 'c3', x: 510, y: 260, label: '施工环岛', signal: { greenSec: 5, redSec: 15, offsetSec: 6, kind: 'long_red' } },
    { id: 'c4', x: 660, y: 260, label: '旧城瓶颈', signal: { greenSec: 5, redSec: 14, offsetSec: 10, kind: 'long_red' } },

    // North corridor (opens fast, then hits mid-corridor dynamic jam & long red)
    { id: 'n1', x: 185, y: 175, label: '北廊入口', signal: { greenSec: 13, redSec: 5, offsetSec: 0 } },
    { id: 'n2', x: 345, y: 110, label: '北高架西', signal: { greenSec: 13, redSec: 5, offsetSec: 12 } },
    { id: 'n3', x: 520, y: 105, label: '北廊长红口', signal: { greenSec: 4, redSec: 16, offsetSec: 6, kind: 'long_red' } },
    { id: 'n4', x: 685, y: 145, label: '北高架东', signal: { greenSec: 9, redSec: 9, offsetSec: 3 } },

    // South corridor (slow opening, then opens into a pure express green wave)
    { id: 's1', x: 185, y: 345, label: '南廊入口', signal: { greenSec: 6, redSec: 12, offsetSec: 5 } },
    { id: 's2', x: 345, y: 410, label: '南廊施工口', signal: { greenSec: 4.5, redSec: 15.5, offsetSec: 7, kind: 'long_red' } },
    { id: 's3', x: 520, y: 415, label: '南快道中段', signal: { greenSec: 14, redSec: 4, offsetSec: 10 } },
    { id: 's4', x: 685, y: 375, label: '南港绿波口', signal: { greenSec: 14, redSec: 4, offsetSec: 2 } },

    // Cross-artery interchange hubs
    { id: 'x1', x: 435, y: 265, label: '跨线立交桥', signal: { greenSec: 14, redSec: 4, offsetSec: 4 } },
    { id: 'x2', x: 600, y: 190, label: '东联联络道', signal: { greenSec: 10, redSec: 8, offsetSec: 1 } },

    { id: 'dest', x: 810, y: 260, label: '终点·东港码头' }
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
    { id: 'e_c4_dest', from: 'c4', to: 'dest', condition: 'narrow', bidirectional: false },

    // North corridor (fast start, mid-corridor dynamic jam & construction trap)
    { id: 'e_n1_n2', from: 'n1', to: 'n2', condition: 'express', bidirectional: false },
    {
      id: 'e_n2_n3',
      from: 'n2',
      to: 'n3',
      condition: 'construction',
      bidirectional: false,
      dynamicJam: { periodSec: 20, jamDurationSec: 11, offsetSec: 4 }
    },
    { id: 'e_n3_n4', from: 'n3', to: 'n4', condition: 'normal', bidirectional: false },
    { id: 'e_n4_dest', from: 'n4', to: 'dest', condition: 'normal', bidirectional: false },

    // South corridor (blocked opening, wide-open expressway finish)
    { id: 'e_s1_s2', from: 's1', to: 's2', condition: 'construction', bidirectional: false },
    { id: 'e_s2_s3', from: 's2', to: 's3', condition: 'normal', bidirectional: false },
    { id: 'e_s3_s4', from: 's3', to: 's4', condition: 'express', bidirectional: false },
    { id: 'e_s4_dest', from: 's4', to: 'dest', condition: 'express', bidirectional: false },

    // Diagonal cross-artery corridor switch links (North -> Interchange x1 -> South expressway)
    { id: 'e_n2_x1', from: 'n2', to: 'x1', condition: 'express', bidirectional: false },
    { id: 'e_x1_s3', from: 'x1', to: 's3', condition: 'express', bidirectional: false },

    // Secondary tactical connectors & bailout ramps
    { id: 'e_c1_n2', from: 'c1', to: 'n2', condition: 'narrow', bidirectional: false },
    { id: 'e_s2_x1', from: 's2', to: 'x1', condition: 'narrow', bidirectional: false },
    { id: 'e_x1_x2', from: 'x1', to: 'x2', condition: 'normal', bidirectional: false },
    { id: 'e_x2_n4', from: 'x2', to: 'n4', condition: 'normal', bidirectional: false },
    { id: 'e_c3_x2', from: 'c3', to: 'x2', condition: 'narrow', bidirectional: false },
    { id: 'e_c3_s4', from: 'c3', to: 's4', condition: 'narrow', bidirectional: false }
  ],
  tips: '起点三条常规道完全对称，切忌直冲中轴！先探北廊抢占高架，雷达扫出北廊施工与潮汐拥堵后，在北高架西果断经跨线立交桥斜切南廊快道直冲终点！',
  designNotes: '16节点难度4迷雾变道关：对称起跑消除开局剧透，北廊中段设施工+潮汐拥堵陷阱，最优路线必须经由跨线立交桥完成北切南的跨廊变道。'
};

export default level09;
