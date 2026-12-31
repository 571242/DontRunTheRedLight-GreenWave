import type { LevelSpec } from '../sim/types';

const level03: LevelSpec = {
  id: 'l03_construction_fog',
  levelNumber: 3,
  title: 'Lv.3 施工迷雾区 · 局部雷达选路',
  subtitle: '视野收窄至 210m！远方红灯与施工路段被雾气遮蔽，必须边开边读前路、临场果断变道。',
  difficulty: 3,
  visibilityRadiusM: 210,
  predictHorizonSec: 5,
  rivalArchetype: 'static_speed',
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 50, y: 225, label: '起点·西郊立交' },
    { id: 'a1', x: 170, y: 225, label: '西门十字', signal: { greenSec: 6, redSec: 13, offsetSec: 6, kind: 'long_red' } },
    { id: 'a2', x: 300, y: 225, label: '修路瓶口', signal: { greenSec: 5, redSec: 14, offsetSec: 9, kind: 'long_red' } },
    { id: 'a3', x: 430, y: 225, label: '商业街口', signal: { greenSec: 6, redSec: 12, offsetSec: 4 } },
    { id: 'u1', x: 175, y: 100, label: '高架北匝', signal: { greenSec: 13, redSec: 5, offsetSec: 1 } },
    { id: 'u2', x: 325, y: 85, label: '北虹桥', signal: { greenSec: 12, redSec: 6, offsetSec: 10 } },
    { id: 'u3', x: 465, y: 115, label: '东环下匝', signal: { greenSec: 12, redSec: 6, offsetSec: 3 } },
    { id: 'd1', x: 180, y: 350, label: '旧厂窄道', signal: { greenSec: 9, redSec: 8, offsetSec: 0 } },
    { id: 'd2', x: 345, y: 355, label: '货站支路', signal: { greenSec: 8, redSec: 10, offsetSec: 5 } },
    { id: 'dest', x: 575, y: 225, label: '终点·机场快线' }
  ],
  edges: [
    // Center trap
    { id: 'c1', from: 'start', to: 'a1', condition: 'normal' },
    { id: 'c2', from: 'a1', to: 'a2', condition: 'construction' },
    { id: 'c3', from: 'a2', to: 'a3', condition: 'congested' },
    { id: 'c4', from: 'a3', to: 'dest', condition: 'normal' },
    // Upper express bypass
    { id: 'u_0', from: 'start', to: 'u1', condition: 'express' },
    { id: 'u_1', from: 'u1', to: 'u2', condition: 'express' },
    { id: 'u_2', from: 'u2', to: 'u3', condition: 'express' },
    { id: 'u_3', from: 'u3', to: 'dest', condition: 'express' },
    // Lower mixed route
    { id: 'd_0', from: 'start', to: 'd1', condition: 'narrow' },
    { id: 'd_1', from: 'd1', to: 'd2', condition: 'normal' },
    { id: 'd_2', from: 'd2', to: 'dest', condition: 'normal' },
    // Mid-route tactical escapes
    { id: 'x1', from: 'a1', to: 'u2', condition: 'express' },
    { id: 'x2', from: 'a1', to: 'd1', condition: 'narrow' },
    { id: 'x3', from: 'a2', to: 'u3', condition: 'normal' },
    { id: 'x4', from: 'a2', to: 'd2', condition: 'narrow' },
    { id: 'x5', from: 'u2', to: 'a3', condition: 'normal' }
  ],
  tips: '中阶迷雾关卡：雷达扫到前方修路或长红灯就立刻借斜向匝道逃逸，不要硬闯红灯带！',
  designNotes: '迷雾引入关：210m 探测圈刚好覆盖前方 1–2 个路口，迫使玩家在行进中做临场路由切换。'
};

export default level03;
