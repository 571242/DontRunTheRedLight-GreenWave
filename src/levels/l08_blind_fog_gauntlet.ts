import type { LevelSpec } from '../sim/types';

const level08: LevelSpec = {
  id: 'l08_blind_fog_gauntlet',
  levelNumber: 8,
  title: 'Lv.8 极夜盲雾终考 · 暗脉绿波',
  subtitle: '难度 5 极限 125m 近光盲雾！长红灯陷阱、周期潮汐拥堵与单行锁路交错，唯有摸出隐藏的跨城绿波暗脉方能破局。',
  difficulty: 5,
  visibilityRadiusM: 125,
  predictHorizonSec: 3,
  rivalArchetype: 'static_speed',
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 45, y: 225, label: '起点·极夜枢纽' },
    // Center naive spine: short distance, triple long-red & storm congestion
    { id: 'c1', x: 165, y: 225, label: '盲雾红灯口', signal: { greenSec: 4.5, redSec: 15.5, offsetSec: 5, kind: 'long_red' } },
    { id: 'c2', x: 300, y: 225, label: '积水施工口', signal: { greenSec: 4.5, redSec: 15.5, offsetSec: 8, kind: 'long_red' } },
    { id: 'c3', x: 440, y: 225, label: '隧道口长红', signal: { greenSec: 5, redSec: 15, offsetSec: 10, kind: 'long_red' } },
    // Upper flank: deceptive tidal jam trap
    { id: 'u1', x: 160, y: 100, label: '北环盲口', signal: { greenSec: 7, redSec: 11, offsetSec: 3 } },
    { id: 'u2', x: 315, y: 85, label: '潮汐高架西', signal: { greenSec: 11, redSec: 6, offsetSec: 12 } },
    { id: 'u3', x: 465, y: 105, label: '潮汐高架东', signal: { greenSec: 12, redSec: 5, offsetSec: 4 } },
    // Hidden green-wave artery (starts south, cuts diagonally north-east through synced greens)
    { id: 'h1', x: 165, y: 350, label: '暗脉南入口', signal: { greenSec: 12, redSec: 6, offsetSec: 1 } },
    { id: 'h2', x: 295, y: 355, label: '江底绿波口', signal: { greenSec: 12, redSec: 6, offsetSec: 12 } },
    { id: 'h3', x: 415, y: 320, label: '暗脉斜匝', signal: { greenSec: 12, redSec: 6, offsetSec: 6 } },
    { id: 'h4', x: 515, y: 270, label: '东港快道', signal: { greenSec: 12, redSec: 6, offsetSec: 0 } },
    { id: 'dest', x: 605, y: 215, label: '终点·灯塔总站' }
  ],
  edges: [
    // Naive shortest path (straight through storm & long reds)
    { id: 'e_c1', from: 'start', to: 'c1', condition: 'congested' },
    { id: 'e_c2', from: 'c1', to: 'c2', condition: 'construction' },
    { id: 'e_c3', from: 'c2', to: 'c3', condition: 'congested' },
    { id: 'e_c4', from: 'c3', to: 'dest', condition: 'narrow' },

    // Upper tidal-jam flank (18s & 16s periodic jams)
    { id: 'e_u1', from: 'start', to: 'u1', condition: 'normal' },
    {
      id: 'e_u2',
      from: 'u1',
      to: 'u2',
      condition: 'express',
      dynamicJam: { periodSec: 18, jamDurationSec: 9, offsetSec: 9 }
    },
    {
      id: 'e_u3',
      from: 'u2',
      to: 'u3',
      condition: 'express',
      dynamicJam: { periodSec: 16, jamDurationSec: 7, offsetSec: 0 }
    },
    { id: 'e_u4', from: 'u3', to: 'dest', condition: 'express' },

    // Hidden green-wave artery (south -> diagonal climb -> dest, with one-way feeder)
    { id: 'e_h1', from: 'start', to: 'h1', condition: 'express', bidirectional: false },
    { id: 'e_h2', from: 'h1', to: 'h2', condition: 'express' },
    { id: 'e_h3', from: 'h2', to: 'h3', condition: 'express', bidirectional: false },
    { id: 'e_h4', from: 'h3', to: 'h4', condition: 'express' },
    { id: 'e_h5', from: 'h4', to: 'dest', condition: 'express' },

    // Cross-artery escape links (some with tidal jams)
    { id: 'e_c1_h2', from: 'c1', to: 'h2', condition: 'normal' },
    {
      id: 'e_c2_u3',
      from: 'c2',
      to: 'u3',
      condition: 'normal',
      dynamicJam: { periodSec: 20, jamDurationSec: 8, offsetSec: 5 }
    },
    { id: 'e_h2_c3', from: 'h2', to: 'c3', condition: 'narrow' },
    { id: 'e_u2_c3', from: 'u2', to: 'c3', condition: 'narrow', bidirectional: false }
  ],
  tips: '极夜 125m 盲雾！北环高架受 16–18 秒潮汐波峰干扰，中路三连长红灯；开局果断南切进入单行暗脉高架，一路吃满绿波直插灯塔总站！',
  designNotes: '难度 5 终局盲驾关：125m 极限视野融合长红灯、16–20s 周期潮汐拥堵、单行锁路与隐藏绿波暗脉，检验全套控速与盲探直觉。'
};

export default level08;
