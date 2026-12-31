import type { LevelSpec } from '../sim/types';

const level12: LevelSpec = {
  id: 'l12_harbor_tunnel_grid',
  levelNumber: 12,
  title: 'Lv.12 跨海隧道网格 · 潮汐暗流',
  subtitle: '21 节点极限 135m 盲雾港区！跨海大桥深陷长红收费口，北隧道暗藏潮汐波峰，唯有下潜南侧海底隧道连穿 12 节点绿波暗流方能破局。',
  difficulty: 5,
  visibilityRadiusM: 135,
  predictHorizonSec: 3,
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 55, y: 340, label: '起点·西岸码头' },

    // Central harbor bridge spine (naive shortest path, AutoCab's trap)
    { id: 'b1', x: 255, y: 340, label: '收费西广场', signal: { greenSec: 4.5, redSec: 16, offsetSec: 6, kind: 'long_red' } },
    { id: 'b2', x: 470, y: 340, label: '跨海大桥中', signal: { greenSec: 4.5, redSec: 16.5, offsetSec: 9, kind: 'long_red' } },
    { id: 'b3', x: 690, y: 340, label: '东岸桥头堡', signal: { greenSec: 5, redSec: 15.5, offsetSec: 4, kind: 'long_red' } },
    { id: 'b4', x: 910, y: 340, label: '港区主闸口', signal: { greenSec: 5, redSec: 15, offsetSec: 10, kind: 'long_red' } },

    // Northern tidal subsea tunnel + mid-harbor island
    { id: 'n1', x: 220, y: 145, label: '北隧道西口', signal: { greenSec: 7, redSec: 11, offsetSec: 5 } },
    { id: 'n2', x: 460, y: 95, label: '海底潮汐西', signal: { greenSec: 8, redSec: 10, offsetSec: 11 } },
    { id: 'n3', x: 720, y: 95, label: '海底潮汐东', signal: { greenSec: 8, redSec: 10, offsetSec: 3 } },
    { id: 'n4', x: 965, y: 155, label: '北港出口', signal: { greenSec: 9, redSec: 9, offsetSec: 13 } },
    { id: 'm1', x: 580, y: 225, label: '中港联络岛', signal: { greenSec: 6, redSec: 12, offsetSec: 7 } },

    // Southern subsea green-wave corridor + east harbor zigzag (12-node optimal route)
    { id: 't1', x: 145, y: 455, label: '南引道闸口', signal: { greenSec: 13, redSec: 5, offsetSec: 0 } },
    { id: 't2', x: 250, y: 545, label: '深海隧道西', signal: { greenSec: 13, redSec: 5, offsetSec: 11 } },
    { id: 't3', x: 375, y: 585, label: '暗流主洞一', signal: { greenSec: 13, redSec: 5, offsetSec: 4 } },
    { id: 't4', x: 505, y: 535, label: '暗流主洞二', signal: { greenSec: 13, redSec: 5, offsetSec: 15 } },
    { id: 't5', x: 625, y: 585, label: '暗流主洞三', signal: { greenSec: 13, redSec: 5, offsetSec: 8 } },
    { id: 't6', x: 750, y: 535, label: '东港涌道口', signal: { greenSec: 13, redSec: 5, offsetSec: 1 } },
    { id: 't7', x: 865, y: 580, label: '集装箱快道', signal: { greenSec: 13, redSec: 5, offsetSec: 12 } },
    { id: 't8', x: 975, y: 505, label: '东岸高架南', signal: { greenSec: 13, redSec: 5, offsetSec: 5 } },
    { id: 't9', x: 1055, y: 430, label: '港口环线', signal: { greenSec: 13, redSec: 5, offsetSec: 0 } },
    { id: 't10', x: 1095, y: 380, label: '灯塔引桥', signal: { greenSec: 13, redSec: 5, offsetSec: 14 } },

    { id: 'dest', x: 1145, y: 340, label: '终点·深水港总站' }
  ],
  edges: [
    // Central bridge naive shortest path
    { id: 'e_b0', from: 'start', to: 'b1', condition: 'congested' },
    { id: 'e_b1', from: 'b1', to: 'b2', condition: 'construction' },
    { id: 'e_b2', from: 'b2', to: 'b3', condition: 'congested' },
    { id: 'e_b3', from: 'b3', to: 'b4', condition: 'construction' },
    { id: 'e_b4', from: 'b4', to: 'dest', condition: 'narrow' },

    // Northern tidal subsea tunnel (periodic jams)
    { id: 'e_n0', from: 'start', to: 'n1', condition: 'normal' },
    {
      id: 'e_n1',
      from: 'n1',
      to: 'n2',
      condition: 'normal',
      dynamicJam: { periodSec: 16, jamDurationSec: 9, offsetSec: 4 }
    },
    {
      id: 'e_n2',
      from: 'n2',
      to: 'n3',
      condition: 'normal',
      dynamicJam: { periodSec: 16, jamDurationSec: 9, offsetSec: 11 }
    },
    { id: 'e_n3', from: 'n3', to: 'n4', condition: 'narrow' },
    { id: 'e_n4', from: 'n4', to: 'dest', condition: 'normal' },

    // Southern subsea green-wave corridor (12 nodes total, one-way express flow)
    { id: 'e_t0', from: 'start', to: 't1', condition: 'express', bidirectional: false },
    { id: 'e_t1', from: 't1', to: 't2', condition: 'express', bidirectional: false },
    { id: 'e_t2', from: 't2', to: 't3', condition: 'express', bidirectional: false },
    { id: 'e_t3', from: 't3', to: 't4', condition: 'express', bidirectional: false },
    { id: 'e_t4', from: 't4', to: 't5', condition: 'express', bidirectional: false },
    { id: 'e_t5', from: 't5', to: 't6', condition: 'express', bidirectional: false },
    { id: 'e_t6', from: 't6', to: 't7', condition: 'express', bidirectional: false },
    { id: 'e_t7', from: 't7', to: 't8', condition: 'express', bidirectional: false },
    { id: 'e_t8', from: 't8', to: 't9', condition: 'express', bidirectional: false },
    { id: 'e_t9', from: 't9', to: 't10', condition: 'express', bidirectional: false },
    { id: 'e_t10', from: 't10', to: 'dest', condition: 'express', bidirectional: false },

    // Mid-harbor island & port grid cross-links
    { id: 'e_n1_b1', from: 'n1', to: 'b1', condition: 'narrow' },
    { id: 'e_n2_m1', from: 'n2', to: 'm1', condition: 'normal' },
    { id: 'e_m1_n3', from: 'm1', to: 'n3', condition: 'normal' },
    { id: 'e_b2_m1', from: 'b2', to: 'm1', condition: 'normal' },
    { id: 'e_m1_b3', from: 'm1', to: 'b3', condition: 'narrow' },
    { id: 'e_n4_b4', from: 'n4', to: 'b4', condition: 'narrow' },
    { id: 'e_b1_t2', from: 'b1', to: 't2', condition: 'narrow', bidirectional: false },
    { id: 'e_b2_t4', from: 'b2', to: 't4', condition: 'construction', bidirectional: false },
    { id: 'e_b3_t6', from: 'b3', to: 't6', condition: 'narrow', bidirectional: false },
    { id: 'e_t4_b2', from: 't4', to: 'b2', condition: 'narrow', bidirectional: false },
    { id: 'e_t6_b3', from: 't6', to: 'b3', condition: 'narrow', bidirectional: false },
    { id: 'e_t8_b4', from: 't8', to: 'b4', condition: 'narrow', bidirectional: false }
  ],
  tips: '21 节点 135m 盲雾海港网格！跨海大桥是长红灯陷阱，北隧道有 16 秒潮汐波峰；开局果断下潜南侧深海隧道，连过十座同步绿波口直奔深水港总站！',
  designNotes: '21 节点跨海隧道网格终局关：结合 135m 近光盲雾、16s 周期潮汐隧道、中港联络岛与 12 节点南侧海底绿波走廊，全面考验长距离盲探与绿波保持。'
};

export default level12;
