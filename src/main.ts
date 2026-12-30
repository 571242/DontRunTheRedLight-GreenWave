import './styles.css';
import { GreenWaveGame, type FinishSummary, type LiveTelemetry } from './engine/game';
import { findLevelById, getAllLevels } from './levels/registry';
import { CONDITION_SPECS } from './sim/physics';

declare global {
  interface Window {
    __GREENWAVE_LAB__?: {
      listLevels: () => Array<{
        id: string;
        title: string;
        difficulty: number;
        visibilityRadiusM: number | null;
        destinationId: string;
      }>;
      loadLevel: (id: string) => boolean;
      reset: () => void;
      autoDriveOptimal: () => void;
      advanceSimulation: (seconds: number) => void;
      getSnapshot: () => Record<string, unknown>;
      getBalanceReport: () => unknown;
    };
  }
}

const levels = getAllLevels();
let activeLevel = levels[0];

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="app-layout">
    <header class="top-bar" id="top-bar" data-storm="light">
      <div class="brand-group">
        <h1 class="brand-title">🚕 别闯红灯 · 绿波竞速</h1>
        <select class="level-select" id="level-select" aria-label="选择关卡">
          ${levels.map((l) => `<option value="${l.id}">${l.title}</option>`).join('')}
        </select>
        <button class="btn btn-sm" id="btn-restart" type="button">重开 (R)</button>
        <button class="btn btn-sm" id="btn-demo" type="button">AI最优线示范</button>
        <button class="btn btn-sm" id="btn-mute" type="button">音效：开</button>
      </div>
      <div class="telemetry-strip" id="telemetry-strip" data-combo-tier="0">
        <span class="metric-chip storm-chip" id="chip-storm">天气 <strong id="m-storm">细雨</strong></span>
        <span class="metric-chip">时间 <strong id="m-time">0.0s</strong></span>
        <span class="metric-chip" id="chip-speed">车速 <strong id="m-speed">0 km/h</strong></span>
        <span class="metric-chip" id="chip-combo" data-combo-tier="0">绿波连过 <strong id="m-combo">0</strong></span>
        <span class="metric-chip warn">刹停损耗 <strong id="m-loss">0.0s</strong></span>
      </div>
    </header>

    <main class="stage-wrap">
      <canvas id="game-canvas"></canvas>
      <div class="race-bars">
        <div class="race-card">
          <div style="font-size:0.84rem;font-weight:700" id="level-headline">${activeLevel.title}</div>
          <div style="font-size:0.75rem;color:var(--muted);margin-top:2px" id="level-vis-tag"></div>
          <div class="bar-row">
            <span style="color:var(--amber)">你的出租车</span>
            <div class="bar-track"><div class="bar-fill player" id="bar-player" style="width:0%"></div></div>
            <span id="pct-player">0%</span>
          </div>
          <div class="bar-row">
            <span style="color:var(--purple)">无人驾驶车</span>
            <div class="bar-track"><div class="bar-fill auto" id="bar-auto" style="width:0%"></div></div>
            <span id="pct-auto">0%</span>
          </div>
        </div>
        <div class="legend-card">
          ${Object.values(CONDITION_SPECS)
            .map(
              (s) =>
                `<span><i class="legend-dot" style="background:${s.color}"></i>${s.label} ${Math.round(s.defaultSpeedMps * 3.6)}km/h</span>`
            )
            .join('')}
        </div>
      </div>
    </main>

    <footer class="bottom-bar">
      <span id="level-tip">${activeLevel.tips}</span>
      <span>操作：点击高亮路口 或 WASD/方向键选路 · 按住 [Space] 轻滑控速卡绿波 · [R] 重开</span>
    </footer>
  </div>
`;

const resultDialog = document.createElement('dialog');
resultDialog.setAttribute('closedby', 'any');
resultDialog.setAttribute('aria-labelledby', 'res-title');
resultDialog.innerHTML = `
  <h1 id="res-title" style="margin:0 0 6px;font-size:1.3rem">抵达终点</h1>
  <p id="res-subtitle" style="margin:0;color:var(--muted);font-size:0.9rem"></p>
  <div class="result-grid" id="res-grid"></div>
  <form method="dialog" style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px">
    <button class="btn" value="retry" autofocus>再跑一次</button>
    <button class="btn btn-primary" value="next" id="btn-next-level">下一关 →</button>
  </form>
`;
document.body.appendChild(resultDialog);

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const topBar = document.getElementById('top-bar')!;
const levelSelect = document.getElementById('level-select') as HTMLSelectElement;
const telemetryStrip = document.getElementById('telemetry-strip') as HTMLElement;
const chipSpeed = document.getElementById('chip-speed') as HTMLElement;
const chipCombo = document.getElementById('chip-combo') as HTMLElement;
const mStorm = document.getElementById('m-storm')!;
const mTime = document.getElementById('m-time')!;
const mSpeed = document.getElementById('m-speed')!;
const mCombo = document.getElementById('m-combo')!;
const mLoss = document.getElementById('m-loss')!;
const barPlayer = document.getElementById('bar-player') as HTMLElement;
const barAuto = document.getElementById('bar-auto') as HTMLElement;
const pctPlayer = document.getElementById('pct-player')!;
const pctAuto = document.getElementById('pct-auto')!;
const levelHeadline = document.getElementById('level-headline')!;
const levelVisTag = document.getElementById('level-vis-tag')!;
const levelTip = document.getElementById('level-tip')!;

function updateLevelMetaUI(): void {
  levelHeadline.textContent = activeLevel.title;
  levelVisTag.textContent =
    activeLevel.visibilityRadiusM === null
      ? `视野：全图可见 · 预测 ${activeLevel.predictHorizonSec}s`
      : `视野：雷达迷雾 ${activeLevel.visibilityRadiusM}m · 临场预测 ${activeLevel.predictHorizonSec}s`;
  levelTip.textContent = activeLevel.tips;
  levelSelect.value = activeLevel.id;

  const stormTier =
    activeLevel.difficulty >= 4 ? 'heavy' : activeLevel.visibilityRadiusM !== null || activeLevel.difficulty >= 3 ? 'radar' : activeLevel.difficulty >= 2 ? 'moderate' : 'light';
  topBar.dataset.storm = stormTier;
  mStorm.textContent =
    stormTier === 'heavy' ? '暴雨雷达' : stormTier === 'radar' ? '雨雾雷达' : stormTier === 'moderate' ? '夜雨' : '细雨';
}

const game = new GreenWaveGame(canvas, activeLevel, {
  onTelemetry(t: LiveTelemetry) {
    mTime.textContent = `${t.elapsedSec.toFixed(1)}s`;
    mSpeed.textContent = `${t.speedKmh} km/h`;
    mCombo.textContent = `${t.greenCombo}`;
    mLoss.textContent = `${t.stopPenaltySec.toFixed(1)}s`;
    const comboTier = t.finished ? '0' : String(Math.min(3, Math.max(0, t.greenCombo)));
    if (telemetryStrip.dataset.comboTier !== comboTier) {
      telemetryStrip.dataset.comboTier = comboTier;
      chipCombo.dataset.comboTier = comboTier;
    }
    chipSpeed.classList.toggle('coasting', t.coasting && !t.finished);
    chipCombo.classList.toggle('combo-hot', t.greenCombo >= 2 && !t.finished);
    chipCombo.classList.toggle('combo-surge', t.greenCombo >= 4 && !t.finished);
    barPlayer.style.width = `${t.playerProgressPct}%`;
    barAuto.style.width = `${t.autoProgressPct}%`;
    pctPlayer.textContent = `${t.playerProgressPct}%`;
    pctAuto.textContent = `${t.autoProgressPct}%`;
  },
  onFinish(summary: FinishSummary) {
    const titleEl = resultDialog.querySelector('#res-title')!;
    const subEl = resultDialog.querySelector('#res-subtitle')!;
    const gridEl = resultDialog.querySelector('#res-grid')!;
    titleEl.textContent = summary.won ? '🏆 跑赢无人驾驶车！' : '⏱️ 差一点，无人车先一步抵达';
    subEl.textContent = summary.won
      ? `你比无人驾驶快了 ${(summary.autoTimeSec - summary.playerTimeSec).toFixed(2)} 秒，完美诠释老司机绿波直觉！`
      : `无人车耗时 ${summary.autoTimeSec.toFixed(1)}s；尽量避开红灯刹停和拥堵段再试一次！`;
    gridEl.innerHTML = `
      <div class="result-stat"><small>你的送达时间</small><strong>${summary.playerTimeSec.toFixed(2)}s</strong></div>
      <div class="result-stat"><small>无人驾驶对手</small><strong style="color:var(--purple)">${summary.autoTimeSec.toFixed(2)}s</strong></div>
      <div class="result-stat"><small>理论最优参考</small><strong style="color:var(--green)">${summary.optimalTimeSec.toFixed(2)}s</strong></div>
      <div class="result-stat"><small>红灯刹停 / 损耗</small><strong style="color:var(--red)">${summary.redStops} 次 / ${summary.stopPenaltySec}s</strong></div>
    `;
    if (!resultDialog.open) {
      resultDialog.showModal();
    }
  }
});

updateLevelMetaUI();

resultDialog.addEventListener('close', () => {
  const val = resultDialog.returnValue;
  resultDialog.returnValue = '';
  if (val === 'next') {
    const idx = levels.findIndex((l) => l.id === activeLevel.id);
    activeLevel = levels[(idx + 1) % levels.length];
    game.loadLevel(activeLevel);
    updateLevelMetaUI();
  } else if (val === 'retry') {
    game.reset();
  }
});

levelSelect.addEventListener('change', () => {
  const found = findLevelById(levelSelect.value);
  if (found) {
    activeLevel = found;
    game.loadLevel(activeLevel);
    updateLevelMetaUI();
  }
});

document.getElementById('btn-restart')!.addEventListener('click', () => game.reset());
document.getElementById('btn-demo')!.addEventListener('click', () => game.autoDriveOptimal());
const btnMute = document.getElementById('btn-mute')!;
btnMute.addEventListener('click', () => {
  const next = !game.getAudio().isMuted();
  game.getAudio().setMuted(next);
  if (!next) {
    game.getAudio().unlock();
  }
  btnMute.textContent = next ? '音效：关' : '音效：开';
});

window.__GREENWAVE_LAB__ = {
  listLevels: () =>
    levels.map((l) => ({
      id: l.id,
      title: l.title,
      difficulty: l.difficulty,
      visibilityRadiusM: l.visibilityRadiusM,
      destinationId: l.destinationId
    })),
  loadLevel: (id: string) => {
    const found = findLevelById(id);
    if (!found) return false;
    activeLevel = found;
    game.loadLevel(activeLevel);
    updateLevelMetaUI();
    return true;
  },
  reset: () => game.reset(),
  autoDriveOptimal: () => game.autoDriveOptimal(),
  advanceSimulation: (seconds: number) => game.advanceSimulation(seconds),
  getSnapshot: () => game.getSnapshot(),
  getBalanceReport: () => game.getBalanceReport()
};
