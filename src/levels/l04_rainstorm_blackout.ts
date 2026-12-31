import type { LevelSpec } from '../sim/types';

const level04: LevelSpec = {
  id: 'l04_rainstorm_blackout',
  levelNumber: 4,
  title: 'Lv.4 暴雨黑雾急单 · 极限盲驾绿波',
  subtitle: '视野压至 145m 近光探测圈！暴雨拥堵、窄巷、长红灯与高架暗道交织，全凭临场直觉与节奏控速制胜。',
  difficulty: 4,
  visibilityRadiusM: 145,
  predictHorizonSec: 3,
  rivalArchetype: 'static_speed',
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 45, y: 220, label: '起点·暴雨车站' },
    { id: 'm1', x: 155, y: 220, label: '积水主路', signal: { greenSec: 5, redSec: 14, offsetSec: 5, kind: 'long_red' } },
    { id: 'm2', x: 280, y: 220, label: '故障信号口', signal: { greenSec: 5, redSec: 15, offsetSec: 7, kind: 'long_red' } },
    { id: 'm3', x: 410, y: 220, label: '隧道口拥堵', signal: { greenSec: 6, redSec: 13, offsetSec: 8, kind: 'long_red' } },
    { id: 't1', x: 155, y: 95, label: '北桥引道', signal: { greenSec: 8, redSec: 10, offsetSec: 3 } },
    { id: 't2', x: 295, y: 80, label: '北高架中段', signal: { greenSec: 11, redSec: 6, offsetSec: 12 } },
    { id: 't3', x: 445, y: 95, label: '海港快线口', signal: { greenSec: 12, redSec: 5, offsetSec: 2 } },
    { id: 'b1', x: 155, y: 345, label: '南港高架', signal: { greenSec: 13, redSec: 5, offsetSec: 0 } },
    { id: 'b2', x: 295, y: 355, label: '江底快隧', signal: { greenSec: 13, redSec: 5, offsetSec: 7 } },
    { id: 'b3', x: 445, y: 340, label: '南岸出口', signal: { greenSec: 13, redSec: 5, offsetSec: 14 } },
    { id: 'dest', x: 575, y: 220, label: '终点·跨海医院' }
  ],
  edges: [
    // Center storm jam
    { id: 'e_c1', from: 'start', to: 'm1', condition: 'congested' },
    { id: 'e_c2', from: 'm1', to: 'm2', condition: 'construction' },
    { id: 'e_c3', from: 'm2', to: 'm3', condition: 'congested' },
    { id: 'e_c4', from: 'm3', to: 'dest', condition: 'narrow' },
    // Top deceptive route (starts slow/construction, fast later)
    { id: 'e_t1', from: 'start', to: 't1', condition: 'narrow' },
    { id: 'e_t2', from: 't1', to: 't2', condition: 'construction' },
    { id: 'e_t3', from: 't2', to: 't3', condition: 'express' },
    { id: 'e_t4', from: 't3', to: 'dest', condition: 'express' },
    // Bottom hidden express green wave (true optimal night-shift artery)
    { id: 'e_b1', from: 'start', to: 'b1', condition: 'express' },
    { id: 'e_b2', from: 'b1', to: 'b2', condition: 'express' },
    { id: 'e_b3', from: 'b2', to: 'b3', condition: 'express' },
    { id: 'e_b4', from: 'b3', to: 'dest', condition: 'express' },
    // Cross-artery escape links
    { id: 'e_x1', from: 'm1', to: 'b2', condition: 'normal' },
    { id: 'e_x2', from: 't1', to: 'm2', condition: 'narrow' },
    { id: 'e_x3', from: 'm2', to: 't3', condition: 'normal' },
    { id: 'e_x4', from: 'b2', to: 'm3', condition: 'narrow' }
  ],
  tips: '暴雨低能见度下，善用 [Space] 轻柔滑行控速避开刹停，一旦探测到青色高架快道立刻切入！',
  designNotes: '高阶暴雨迷雾关：145m 紧凑视野让玩家一次仅看清下 1 个路口，强调动态探索与控速节奏。'
};

export default level04;
