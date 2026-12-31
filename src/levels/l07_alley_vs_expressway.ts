import type { LevelSpec } from '../sim/types';

const level07: LevelSpec = {
  id: 'l07_alley_vs_expressway',
  levelNumber: 7,
  title: 'Lv.7 窄巷捷径 vs 高架大绕行',
  subtitle: '165m 视野双解法博弈：北侧窄巷单行捷径距离极短且全绿，南侧高架外环虽远却极速飞驰，两条路线势均力敌！',
  difficulty: 4,
  visibilityRadiusM: 165,
  predictHorizonSec: 4,
  rivalArchetype: 'static_speed',
  originId: 'start',
  destinationId: 'dest',
  nodes: [
    { id: 'start', x: 55, y: 225, label: '起点·城西枢纽' },
    // Naive center trap (shortest overall distance, brutal stops & congestion)
    { id: 'm1', x: 185, y: 225, label: '中心堵点', signal: { greenSec: 5, redSec: 15, offsetSec: 6, kind: 'long_red' } },
    { id: 'm2', x: 325, y: 225, label: '施工十字', signal: { greenSec: 5, redSec: 15, offsetSec: 9, kind: 'long_red' } },
    { id: 'm3', x: 455, y: 225, label: '商业窄口', signal: { greenSec: 6, redSec: 13, offsetSec: 5, kind: 'long_red' } },
    // Solution A: Tight northern one-way narrow alley shortcut (short distance, zero red stops)
    { id: 'a1', x: 180, y: 160, label: '单行巷口', signal: { greenSec: 13, redSec: 5, offsetSec: 0 } },
    { id: 'a2', x: 320, y: 150, label: '老街暗巷', signal: { greenSec: 13, redSec: 5, offsetSec: 8 } },
    { id: 'a3', x: 455, y: 160, label: '北巷出口', signal: { greenSec: 13, redSec: 5, offsetSec: 15 } },
    // Solution B: Wide southern high-speed expressway detour (longer arc, 22 m/s green wave)
    { id: 'x1', x: 115, y: 395, label: '南高架西匝', signal: { greenSec: 13, redSec: 5, offsetSec: 0 } },
    { id: 'x2', x: 315, y: 445, label: '跨江高架桥', signal: { greenSec: 13, redSec: 5, offsetSec: 10 } },
    { id: 'x3', x: 525, y: 395, label: '南高架东匝', signal: { greenSec: 13, redSec: 5, offsetSec: 1 } },
    { id: 'dest', x: 585, y: 225, label: '终点·会展中心' }
  ],
  edges: [
    // Center naive shortest path
    { id: 'e_m0', from: 'start', to: 'm1', condition: 'congested' },
    { id: 'e_m1', from: 'm1', to: 'm2', condition: 'construction' },
    { id: 'e_m2', from: 'm2', to: 'm3', condition: 'congested' },
    { id: 'e_m3', from: 'm3', to: 'dest', condition: 'narrow' },

    // Solution A: Narrow one-way alley shortcut (bidirectional: false)
    { id: 'e_a0', from: 'start', to: 'a1', condition: 'normal', bidirectional: false },
    { id: 'e_a1', from: 'a1', to: 'a2', condition: 'narrow', speedLimit: 14.5, bidirectional: false },
    { id: 'e_a2', from: 'a2', to: 'a3', condition: 'narrow', speedLimit: 14.5, bidirectional: false },
    { id: 'e_a3', from: 'a3', to: 'dest', condition: 'normal', bidirectional: false },

    // Solution B: Wide high-speed expressway detour
    { id: 'e_x0', from: 'start', to: 'x1', condition: 'express' },
    { id: 'e_x1', from: 'x1', to: 'x2', condition: 'express' },
    { id: 'e_x2', from: 'x2', to: 'x3', condition: 'express' },
    { id: 'e_x3', from: 'x3', to: 'dest', condition: 'express' },

    // Mid-run bailout links (one-way from center to flanks)
    { id: 'e_m1_a2', from: 'm1', to: 'a2', condition: 'narrow', bidirectional: false },
    { id: 'e_m1_x2', from: 'm1', to: 'x2', condition: 'normal' },
    { id: 'e_m2_a3', from: 'm2', to: 'a3', condition: 'narrow', bidirectional: false },
    { id: 'e_m2_x3', from: 'm2', to: 'x3', condition: 'normal' }
  ],
  tips: '双解法博弈：北侧是不可逆的单行窄巷捷径（路短灯绿），南侧是极速高架大绕行（路远但全速狂飙）。远离中路长红灯施工带，任选其一都能甩开无人车！',
  designNotes: '双优解对比关：精确平衡北侧单行窄巷捷径与南侧高架外环的通关耗时，提供两种截然不同风格的制胜路线。'
};

export default level07;
