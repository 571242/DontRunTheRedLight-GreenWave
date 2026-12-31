import type { LevelSpec } from '../sim/types';

const level01: LevelSpec = {
  id: 'l01_grayport_first_night',
  levelNumber: 1,
  title: 'Lv.1 灰渡口初夜 · 绿波入门',
  subtitle: '全图可见 + 实时灯时预测：走直线看似最近，实则连撞长红灯与拥堵；绕行北侧高架绿波道反而快一大截！',
  difficulty: 1,
  visibilityRadiusM: null,
  predictHorizonSec: 12,
  rivalArchetype: 'gps_shortest',
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 60, y: 210, label: '起点·码头站' },
    { id: 'mid_1', x: 210, y: 210, label: '旧城红灯口', signal: { greenSec: 6, redSec: 14, offsetSec: 6, kind: 'long_red' } },
    { id: 'mid_2', x: 370, y: 210, label: '货运堵点', signal: { greenSec: 6, redSec: 13, offsetSec: 7, kind: 'long_red' } },
    { id: 'north_1', x: 185, y: 95, label: '高架北入口', signal: { greenSec: 12, redSec: 6, offsetSec: 0 } },
    { id: 'north_2', x: 385, y: 95, label: '绿波跨海桥', signal: { greenSec: 12, redSec: 6, offsetSec: 14 } },
    { id: 'south_1', x: 240, y: 335, label: '老巷支路', signal: { greenSec: 9, redSec: 8, offsetSec: 2 } },
    { id: 'dest', x: 530, y: 210, label: '终点·新港大厦' }
  ],
  edges: [
    // Naive straight center path: short distance, brutal congestion + long red lights
    { id: 'e_s_m1', from: 'start', to: 'mid_1', condition: 'congested' },
    { id: 'e_m1_m2', from: 'mid_1', to: 'mid_2', condition: 'construction' },
    { id: 'e_m2_d', from: 'mid_2', to: 'dest', condition: 'normal' },
    // Northern green-wave express arc: slightly longer, high speed & synced green lights
    { id: 'e_s_n1', from: 'start', to: 'north_1', condition: 'express' },
    { id: 'e_n1_n2', from: 'north_1', to: 'north_2', condition: 'express' },
    { id: 'e_n2_d', from: 'north_2', to: 'dest', condition: 'express' },
    // Cross-links and southern narrow alley
    { id: 'e_n1_m1', from: 'north_1', to: 'mid_1', condition: 'normal' },
    { id: 'e_s_so1', from: 'start', to: 'south_1', condition: 'narrow' },
    { id: 'e_so1_m2', from: 'south_1', to: 'mid_2', condition: 'narrow' },
    { id: 'e_so1_d', from: 'south_1', to: 'dest', condition: 'normal' }
  ],
  tips: '无人驾驶车只会死磕直线最短路。趁开局看清全图灯时，果断切向北侧青色高架道，吃满绿波不停顿！',
  designNotes: '教学关：用最直观的“中心直路拥堵+长红灯 vs 北侧高架绿波”建立起停加速度损耗直觉。'
};

export default level01;
