import type { LevelSpec } from '../sim/types';

const level11: LevelSpec = {
  id: 'l11_overpass_interchange',
  levelNumber: 11,
  title: 'Lv.11 立体立交枢纽 · 十一连环高架',
  subtitle: '20 节点多层都市立交！底层直道看似最短却深陷长红灯与施工带，唯有切入北侧 12 节点高架匝道吃满绿波方能甩开无人车。',
  difficulty: 4,
  visibilityRadiusM: 160,
  predictHorizonSec: 4,
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 60, y: 340, label: '起点·西城立交' },

    // Central ground-level boulevard (naive shortest distance, heavy congestion + long reds)
    { id: 'g1', x: 240, y: 340, label: '底层西十字', signal: { greenSec: 4.5, redSec: 15.5, offsetSec: 6, kind: 'long_red' } },
    { id: 'g2', x: 440, y: 340, label: '环岛堵点', signal: { greenSec: 4.5, redSec: 16.5, offsetSec: 9, kind: 'long_red' } },
    { id: 'g3', x: 650, y: 340, label: '施工瓶颈', signal: { greenSec: 5, redSec: 15, offsetSec: 4, kind: 'long_red' } },
    { id: 'g4', x: 870, y: 340, label: '东辅道口', signal: { greenSec: 5, redSec: 15, offsetSec: 11, kind: 'long_red' } },

    // Multi-tier elevated overpass green-wave corridor (12-node optimal path: start -> r1..r10 -> dest)
    { id: 'r1', x: 145, y: 230, label: '北引桥匝口', signal: { greenSec: 13, redSec: 5, offsetSec: 0 } },
    { id: 'r2', x: 235, y: 130, label: '西北高架弯', signal: { greenSec: 13, redSec: 5, offsetSec: 11 } },
    { id: 'r3', x: 355, y: 95, label: '北环主桥西', signal: { greenSec: 13, redSec: 5, offsetSec: 5 } },
    { id: 'r4', x: 475, y: 145, label: '立交上层西', signal: { greenSec: 13, redSec: 5, offsetSec: 16 } },
    { id: 'r5', x: 575, y: 95, label: '跨线主梁', signal: { greenSec: 13, redSec: 5, offsetSec: 10 } },
    { id: 'r6', x: 690, y: 145, label: '立交上层东', signal: { greenSec: 13, redSec: 5, offsetSec: 4 } },
    { id: 'r7', x: 800, y: 95, label: '北环主桥东', signal: { greenSec: 13, redSec: 5, offsetSec: 15 } },
    { id: 'r8', x: 915, y: 145, label: '东北盘桥', signal: { greenSec: 13, redSec: 5, offsetSec: 9 } },
    { id: 'r9', x: 1010, y: 225, label: '东下匝道', signal: { greenSec: 13, redSec: 5, offsetSec: 2 } },
    { id: 'r10', x: 1065, y: 290, label: '枢纽汇流口', signal: { greenSec: 13, redSec: 5, offsetSec: 1 } },

    // Southern tidal-jam arterial (decoy / mid-run alternate corridor)
    { id: 's1', x: 245, y: 495, label: '南辅道西口', signal: { greenSec: 8, redSec: 10, offsetSec: 4 } },
    { id: 's2', x: 480, y: 540, label: '潮汐主干西', signal: { greenSec: 7, redSec: 11, offsetSec: 9 } },
    { id: 's3', x: 720, y: 540, label: '潮汐主干东', signal: { greenSec: 8, redSec: 10, offsetSec: 3 } },
    { id: 's4', x: 945, y: 485, label: '南立交回转', signal: { greenSec: 9, redSec: 9, offsetSec: 12 } },

    { id: 'dest', x: 1140, y: 340, label: '终点·中央商务区' }
  ],
  edges: [
    // Central ground-level spine (shortest distance)
    { id: 'e_g0', from: 'start', to: 'g1', condition: 'congested' },
    { id: 'e_g1', from: 'g1', to: 'g2', condition: 'construction' },
    { id: 'e_g2', from: 'g2', to: 'g3', condition: 'congested' },
    { id: 'e_g3', from: 'g3', to: 'g4', condition: 'construction' },
    { id: 'e_g4', from: 'g4', to: 'dest', condition: 'narrow' },

    // Elevated overpass one-way green-wave chain (12 nodes total)
    { id: 'e_r0', from: 'start', to: 'r1', condition: 'express', bidirectional: false },
    { id: 'e_r1', from: 'r1', to: 'r2', condition: 'express', bidirectional: false },
    { id: 'e_r2', from: 'r2', to: 'r3', condition: 'express', bidirectional: false },
    { id: 'e_r3', from: 'r3', to: 'r4', condition: 'express', bidirectional: false },
    { id: 'e_r4', from: 'r4', to: 'r5', condition: 'express', bidirectional: false },
    { id: 'e_r5', from: 'r5', to: 'r6', condition: 'express', bidirectional: false },
    { id: 'e_r6', from: 'r6', to: 'r7', condition: 'express', bidirectional: false },
    { id: 'e_r7', from: 'r7', to: 'r8', condition: 'express', bidirectional: false },
    { id: 'e_r8', from: 'r8', to: 'r9', condition: 'express', bidirectional: false },
    { id: 'e_r9', from: 'r9', to: 'r10', condition: 'express', bidirectional: false },
    { id: 'e_r10', from: 'r10', to: 'dest', condition: 'express', bidirectional: false },

    // Southern tidal arterial (periodic jams)
    { id: 'e_s0', from: 'start', to: 's1', condition: 'normal' },
    {
      id: 'e_s1',
      from: 's1',
      to: 's2',
      condition: 'normal',
      dynamicJam: { periodSec: 18, jamDurationSec: 9, offsetSec: 6 }
    },
    {
      id: 'e_s2',
      from: 's2',
      to: 's3',
      condition: 'normal',
      dynamicJam: { periodSec: 18, jamDurationSec: 9, offsetSec: 12 }
    },
    { id: 'e_s3', from: 's3', to: 's4', condition: 'narrow' },
    { id: 'e_s4', from: 's4', to: 'dest', condition: 'normal' },

    // Multi-tier interchange ramps & bailout links
    { id: 'e_g1_r2', from: 'g1', to: 'r2', condition: 'narrow', bidirectional: false },
    { id: 'e_g2_r4', from: 'g2', to: 'r4', condition: 'construction', bidirectional: false },
    { id: 'e_g3_r6', from: 'g3', to: 'r6', condition: 'narrow', bidirectional: false },
    { id: 'e_r4_g2', from: 'r4', to: 'g2', condition: 'narrow', bidirectional: false },
    { id: 'e_r6_g3', from: 'r6', to: 'g3', condition: 'narrow', bidirectional: false },
    { id: 'e_r8_g4', from: 'r8', to: 'g4', condition: 'narrow', bidirectional: false },
    { id: 'e_g1_s1', from: 'g1', to: 's1', condition: 'normal' },
    { id: 'e_g2_s2', from: 'g2', to: 's2', condition: 'normal' },
    { id: 'e_g3_s3', from: 'g3', to: 's3', condition: 'normal' },
    { id: 'e_g4_s4', from: 'g4', to: 's4', condition: 'normal' }
  ],
  tips: '20 节点立体立交！底层中路是无人车的长红灯泥潭，南侧受周期潮汐拥堵干扰；开局直接上北引桥匝口，顺着单向高架连过十座绿波桥直插中央商务区！',
  designNotes: '20 节点大型立体立交关：以 12 节点单向高架绿波匝道对抗底层长红灯直道与南侧周期潮汐辅道，验证长路径时间依赖 A* 求解与多层路网调度体验。'
};

export default level11;
