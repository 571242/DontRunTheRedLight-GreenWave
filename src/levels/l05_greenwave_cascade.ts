import type { LevelSpec } from '../sim/types';

const level05: LevelSpec = {
  id: 'l05_greenwave_cascade',
  levelNumber: 5,
  title: 'Lv.5 霓虹绿波级联 · 3.5秒相位滑行',
  subtitle: '220m 视野下北侧高架串联 4 个 3.5s 递进相位路口：全速猛冲会撞红刹停，按住 Space 轻柔滑行可一口气连穿全绿波！',
  difficulty: 3,
  visibilityRadiusM: 220,
  predictHorizonSec: 6,
  rivalArchetype: 'signal_avg',
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 45, y: 295, label: '起点·江湾车库' },
    // Four-junction staggered green-wave cascade (3.5s offset progression on 18s cycle)
    { id: 'g1', x: 165, y: 125, label: '绿波一号口', signal: { greenSec: 4.0, redSec: 14.0, offsetSec: 6.2 } },
    { id: 'g2', x: 247, y: 105, label: '绿波二号口', signal: { greenSec: 4.0, redSec: 14.0, offsetSec: 2.7 } },
    { id: 'g3', x: 330, y: 95, label: '绿波三号口', signal: { greenSec: 4.0, redSec: 14.0, offsetSec: 17.2 } },
    { id: 'g4', x: 412, y: 108, label: '绿波四号口', signal: { greenSec: 4.0, redSec: 14.0, offsetSec: 13.7 } },
    // Naive shorter diagonal spine (trapped by construction & long reds)
    { id: 'm1', x: 205, y: 255, label: '旧桥红灯口', signal: { greenSec: 5, redSec: 14, offsetSec: 6, kind: 'long_red' } },
    { id: 'm2', x: 385, y: 215, label: '商圈堵点', signal: { greenSec: 5, redSec: 14, offsetSec: 9, kind: 'long_red' } },
    // Southern mixed relief route
    { id: 's1', x: 195, y: 365, label: '南岸辅道', signal: { greenSec: 9, redSec: 9, offsetSec: 2 } },
    { id: 's2', x: 365, y: 350, label: '货运高架口', signal: { greenSec: 8, redSec: 10, offsetSec: 11 } },
    { id: 's3', x: 495, y: 280, label: '东区匝道', signal: { greenSec: 9, redSec: 8, offsetSec: 4 } },
    { id: 'dest', x: 585, y: 165, label: '终点·天文台站' }
  ],
  edges: [
    // Northern 4-junction green-wave cascade
    { id: 'e_s_g1', from: 'start', to: 'g1', condition: 'express' },
    { id: 'e_g1_g2', from: 'g1', to: 'g2', condition: 'express' },
    { id: 'e_g2_g3', from: 'g2', to: 'g3', condition: 'express' },
    { id: 'e_g3_g4', from: 'g3', to: 'g4', condition: 'express' },
    { id: 'e_g4_d', from: 'g4', to: 'dest', condition: 'express' },
    // Naive shortest path (center diagonal)
    { id: 'e_s_m1', from: 'start', to: 'm1', condition: 'construction' },
    { id: 'e_m1_m2', from: 'm1', to: 'm2', condition: 'congested' },
    { id: 'e_m2_d', from: 'm2', to: 'dest', condition: 'normal' },
    // Southern mixed route
    { id: 'e_s_s1', from: 'start', to: 's1', condition: 'normal' },
    { id: 'e_s1_s2', from: 's1', to: 's2', condition: 'narrow' },
    { id: 'e_s2_s3', from: 's2', to: 's3', condition: 'normal' },
    { id: 'e_s3_d', from: 's3', to: 'dest', condition: 'express' },
    // Tactical connectors
    { id: 'e_m1_g2', from: 'm1', to: 'g2', condition: 'normal' },
    { id: 'e_g3_m2', from: 'g3', to: 'm2', condition: 'narrow' },
    { id: 'e_m2_s3', from: 'm2', to: 's3', condition: 'normal' }
  ],
  tips: '北侧青色高架 4 个路口每隔 3.5 秒依次转绿！接近绿波一号口时按住 [Space] 提前滑行对拍，不刹停即可吃满四连绿波！',
  designNotes: '绿波级联教学进阶关：4 路口 3.5s 递进相位配合 220m 视野，精准检验 Space 滑行控速对保速连穿的决定性收益。'
};

export default level05;
