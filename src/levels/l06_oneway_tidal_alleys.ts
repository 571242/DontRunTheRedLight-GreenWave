import type { LevelSpec } from '../sim/types';

const level06: LevelSpec = {
  id: 'l06_oneway_tidal_alleys',
  levelNumber: 6,
  title: 'Lv.6 单行潮汐旧城 · 不可逆巷道',
  subtitle: '185m 视野 + 不对称单行道与 16–20s 周期潮汐拥堵：选错单行窄巷无法掉头，必须预判潮汐波谷果断切线！',
  difficulty: 4,
  visibilityRadiusM: 185,
  predictHorizonSec: 4,
  rivalArchetype: 'static_speed',
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 45, y: 195, label: '起点·老钟楼' },
    { id: 'w1', x: 155, y: 110, label: '北单行口', signal: { greenSec: 8, redSec: 9, offsetSec: 4 } },
    { id: 'w2', x: 165, y: 270, label: '南潮汐口', signal: { greenSec: 12, redSec: 6, offsetSec: 0 } },
    { id: 'c1', x: 265, y: 190, label: '鼓楼转盘', signal: { greenSec: 5, redSec: 14, offsetSec: 6, kind: 'long_red' } },
    { id: 'n1', x: 300, y: 80, label: '北巷单行', signal: { greenSec: 7, redSec: 11, offsetSec: 9 } },
    { id: 'n2', x: 445, y: 95, label: '东门潮汐口', signal: { greenSec: 10, redSec: 7, offsetSec: 2 } },
    { id: 's1', x: 315, y: 340, label: '南河快道', signal: { greenSec: 12, redSec: 5, offsetSec: 10 } },
    { id: 's2', x: 455, y: 315, label: '单行出巷口', signal: { greenSec: 12, redSec: 5, offsetSec: 3 } },
    { id: 'c2', x: 405, y: 195, label: '旧城瓶颈', signal: { greenSec: 5, redSec: 15, offsetSec: 8, kind: 'long_red' } },
    { id: 'e1', x: 525, y: 165, label: '外环汇入', signal: { greenSec: 11, redSec: 6, offsetSec: 12 } },
    { id: 'dest', x: 600, y: 225, label: '终点·旧港码头' }
  ],
  edges: [
    // Naive shortest central path (heavy long-red + dynamic jam + construction)
    { id: 'e_s_c1', from: 'start', to: 'c1', condition: 'construction' },
    {
      id: 'e_c1_c2',
      from: 'c1',
      to: 'c2',
      condition: 'normal',
      dynamicJam: { periodSec: 18, jamDurationSec: 10, offsetSec: 3 }
    },
    { id: 'e_c2_dest', from: 'c2', to: 'dest', condition: 'congested' },

    // Northern asymmetric one-way trap with 16s tidal jam
    { id: 'e_s_w1', from: 'start', to: 'w1', condition: 'normal', bidirectional: false },
    {
      id: 'e_w1_n1',
      from: 'w1',
      to: 'n1',
      condition: 'narrow',
      bidirectional: false,
      dynamicJam: { periodSec: 16, jamDurationSec: 8, offsetSec: 11 }
    },
    { id: 'e_n1_n2', from: 'n1', to: 'n2', condition: 'normal', bidirectional: false },
    { id: 'e_n2_e1', from: 'n2', to: 'e1', condition: 'express', bidirectional: false },
    { id: 'e_e1_dest', from: 'e1', to: 'dest', condition: 'express' },

    // Southern tactical one-way + tidal-clear express arc
    { id: 'e_s_w2', from: 'start', to: 'w2', condition: 'express', bidirectional: false },
    {
      id: 'e_w2_s1',
      from: 'w2',
      to: 's1',
      condition: 'express',
      dynamicJam: { periodSec: 20, jamDurationSec: 6, offsetSec: 0 }
    },
    { id: 'e_s1_s2', from: 's1', to: 's2', condition: 'express', bidirectional: false },
    { id: 'e_s2_dest', from: 's2', to: 'dest', condition: 'express' },

    // Asymmetric one-way cross-alleys (commit-only transitions, no dead ends)
    { id: 'e_w1_c1', from: 'w1', to: 'c1', condition: 'narrow', bidirectional: false },
    { id: 'e_w2_c1', from: 'w2', to: 'c1', condition: 'narrow', bidirectional: false },
    { id: 'e_c1_s1', from: 'c1', to: 's1', condition: 'normal', bidirectional: false },
    { id: 'e_c2_e1', from: 'c2', to: 'e1', condition: 'normal', bidirectional: false },
    { id: 'e_n1_c2', from: 'n1', to: 'c2', condition: 'narrow', bidirectional: false }
  ],
  tips: '老城多为单行道（脉冲圆环仅指向可通行方向），切入后无法掉头！注意 16–20 秒周期潮汐拥堵：南河快道开局 6 秒后即转畅通，避开中路和北巷波峰！',
  designNotes: '不对称单行+潮汐拥堵关：组合多条 bidirectional:false 单行巷道与 16/18/20s 周期 dynamicJam，强化路线承诺与波峰预判。'
};

export default level06;
