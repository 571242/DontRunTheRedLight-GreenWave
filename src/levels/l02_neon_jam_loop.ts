import type { LevelSpec } from '../sim/types';

const level02: LevelSpec = {
  id: 'l02_neon_jam_loop',
  levelNumber: 2,
  title: 'Lv.2 霓虹拥堵环线 · 多岔路博弈',
  subtitle: '全图视野 + 窄巷/施工/动态波峰拥堵交错：中途切线避开长红灯与施工路段，甩开无人车！',
  difficulty: 2,
  visibilityRadiusM: null,
  predictHorizonSec: 8,
  rivalArchetype: 'gps_shortest',
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 55, y: 220, label: '起点·夜市广场' },
    { id: 'c1', x: 185, y: 220, label: '中心环岛', signal: { greenSec: 6, redSec: 13, offsetSec: 5, kind: 'long_red' } },
    { id: 'c2', x: 335, y: 220, label: '地铁施工口', signal: { greenSec: 6, redSec: 14, offsetSec: 8, kind: 'long_red' } },
    { id: 'n1', x: 170, y: 90, label: '北外环西', signal: { greenSec: 11, redSec: 7, offsetSec: 2 } },
    { id: 'n2', x: 340, y: 80, label: '北外环东', signal: { greenSec: 10, redSec: 7, offsetSec: 11 } },
    { id: 's1', x: 185, y: 345, label: '南岸窄街', signal: { greenSec: 12, redSec: 6, offsetSec: 0 } },
    { id: 's2', x: 365, y: 340, label: '南滨海快道', signal: { greenSec: 13, redSec: 5, offsetSec: 9 } },
    { id: 'e1', x: 470, y: 155, label: '东区立交', signal: { greenSec: 10, redSec: 6, offsetSec: 4 } },
    { id: 'dest', x: 560, y: 225, label: '终点·科技港' }
  ],
  edges: [
    // Direct center spine (shortest distance, worst stops + jam)
    { id: 'e1', from: 'start', to: 'c1', condition: 'congested' },
    { id: 'e2', from: 'c1', to: 'c2', condition: 'construction' },
    { id: 'e3', from: 'c2', to: 'dest', condition: 'narrow' },
    // North mixed route (partially jammed)
    { id: 'e4', from: 'start', to: 'n1', condition: 'normal' },
    { id: 'e5', from: 'n1', to: 'n2', condition: 'construction', dynamicJam: { periodSec: 18, jamDurationSec: 7, offsetSec: 2 } },
    { id: 'e6', from: 'n2', to: 'e1', condition: 'express' },
    { id: 'e7', from: 'e1', to: 'dest', condition: 'express' },
    // South golden route: narrow start -> high-speed coastal express
    { id: 'e8', from: 'start', to: 's1', condition: 'normal' },
    { id: 'e9', from: 's1', to: 's2', condition: 'express' },
    { id: 'e10', from: 's2', to: 'dest', condition: 'express' },
    // Tactical diagonal connectors
    { id: 'e11', from: 'n1', to: 'c1', condition: 'narrow' },
    { id: 'e12', from: 'c1', to: 's1', condition: 'normal' },
    { id: 'e13', from: 'c2', to: 'e1', condition: 'normal' },
    { id: 'e14', from: 'c2', to: 's2', condition: 'narrow' }
  ],
  tips: '别只盯着北路！北外环中段存在周期性拥堵，南滨海快道起步虽平平但后段全线高架绿波。',
  designNotes: '中级全图关：引入三条竞争通道与动态波峰拥堵，检验玩家对全段均速而非单段速度的判断。'
};

export default level02;
