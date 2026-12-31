import './styles.css';
import { CareerStore, type LevelCareerRecord } from './engine/career';
import { GreenWaveGame, type CameraMode, type FinishSummary, type GameStatusEvent, type LiveTelemetry } from './engine/game';
import { renderRouteMinimap } from './engine/minimap';
import { findLevelById, getAllLevels } from './levels/registry';
import { CONDITION_SPECS } from './sim/physics';
import { getRivalArchetype, getRivalArchetypeMeta } from './sim/solver';
import type { LevelSpec } from './sim/types';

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
      toggleCameraMode: () => CameraMode;
      setCameraMode: (mode: CameraMode) => void;
      getSnapshot: () => Record<string, unknown>;
      getBalanceReport: () => unknown;
    };
  }
}

const levels = getAllLevels();
let activeLevel = levels[0];
const careerStore = new CareerStore();

function formatLevelOptionLabel(level: LevelSpec, record: LevelCareerRecord | null): string {
  if (!record) return level.title;
  const statusIcon = record.won ? '🏆' : '⏱';
  const medalIcon = record.zeroStopMedal ? ' ⚡' : '';
  return `${level.title} · ${statusIcon} ${record.bestTimeSec.toFixed(2)}s${medalIcon}`;
}

function renderLegendSwatch(condKey: string, spec: (typeof CONDITION_SPECS)[keyof typeof CONDITION_SPECS]): string {
  const strokeWidth = Math.min(spec.widthPx, 7);
  const lineCap = spec.dashPattern.length > 0 ? 'butt' : 'round';
  const dashAttr = spec.dashPattern.length > 0 ? ` stroke-dasharray="${spec.dashPattern.join(' ')}"` : '';
  const centerRail = spec.centerLine
    ? '<line x1="2" y1="6" x2="32" y2="6" stroke="#e6fcff" stroke-width="1.8" stroke-linecap="round" />'
    : '';
  return `<svg class="legend-swatch" data-condition="${condKey}" width="34" height="12" viewBox="0 0 34 12" aria-hidden="true" focusable="false"><line x1="1" y1="6" x2="33" y2="6" stroke="${spec.color}" stroke-width="${strokeWidth}" stroke-linecap="${lineCap}"${dashAttr} />${centerRail}</svg>`;
}

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="app-layout">
    <header class="top-bar" id="top-bar" data-storm="light">
      <div class="brand-group">
        <h1 class="brand-title"><span aria-hidden="true">🚕</span> 别闯红灯 · 绿波竞速</h1>
        <select class="level-select" id="level-select" aria-label="选择关卡">
          ${levels.map((l) => `<option value="${l.id}">${formatLevelOptionLabel(l, careerStore.getRecord(l.id))}</option>`).join('')}
        </select>
        <button class="btn btn-sm" id="btn-restart" type="button">重开 (R)</button>
        <button class="btn btn-sm" id="btn-demo" type="button">AI最优线示范</button>
        <button class="btn btn-sm btn-camera" id="btn-camera" type="button" aria-pressed="false" title="切换跟随视角与全图总览 (C)">视角：总览 (C)</button>
        <button class="btn btn-sm" id="btn-mute" type="button" aria-pressed="false">音效：开</button>
      </div>
      <div class="telemetry-strip" id="telemetry-strip" data-combo-tier="0">
        <span class="metric-chip storm-chip" id="chip-storm">天气 <strong id="m-storm">细雨</strong></span>
        <span class="metric-chip">时间 <strong id="m-time">0.0s</strong></span>
        <span class="metric-chip" id="chip-speed">车速 <strong id="m-speed">0 km/h</strong></span>
        <span class="metric-chip" id="chip-combo" data-combo-tier="0">绿波连过 <strong id="m-combo">0</strong></span>
        <span class="metric-chip warn">刹停损耗 <strong id="m-loss">0.0s</strong></span>
        <span class="metric-chip coast-chip" id="m-coast-chip" aria-hidden="true">滑行控速 <strong>ON</strong></span>
      </div>
    </header>

    <main class="stage-wrap">
      <canvas id="game-canvas" tabindex="0" role="img" aria-label="绿波竞速实时路网地图" aria-describedby="canvas-summary">当前浏览器不支持 Canvas，无法显示绿波竞速实时路网地图。</canvas>
      <div id="canvas-summary" class="sr-only"></div>
      <div id="game-status-live" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
      <div class="race-bars">
        <div class="race-card">
          <h2 style="margin:0;font-size:0.84rem;font-weight:700" id="level-headline">${activeLevel.title}</h2>
          <div style="font-size:0.75rem;color:var(--muted);margin-top:2px" id="level-vis-tag"></div>
          <div class="level-career-tag" id="level-career-tag"></div>
          <div class="rival-meta-row">
            <span class="rival-badge" id="level-rival-badge" data-archetype="${getRivalArchetype(activeLevel)}"></span>
          </div>
          <div class="bar-row">
            <span id="label-player" style="color:var(--amber)">你的出租车</span>
            <div class="bar-track" id="track-player" role="progressbar" aria-labelledby="label-player" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="0%"><div class="bar-fill player" id="bar-player" style="width:0%"></div></div>
            <span id="pct-player">0%</span>
          </div>
          <div class="bar-row">
            <span id="label-auto" style="color:var(--purple)">无人驾驶车</span>
            <div class="bar-track" id="track-auto" role="progressbar" aria-labelledby="label-auto" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="0%"><div class="bar-fill auto" id="bar-auto" style="width:0%"></div></div>
            <span id="pct-auto">0%</span>
          </div>
        </div>
        <ul class="legend-card" aria-label="路况图例">
          ${Object.entries(CONDITION_SPECS)
            .map(
              ([key, s]) =>
                `<li class="legend-item">${renderLegendSwatch(key, s)}${s.label} ${Math.round(s.defaultSpeedMps * 3.6)}km/h</li>`
            )
            .join('')}
        </ul>
      </div>
    </main>

    <footer class="bottom-bar">
      <span id="level-tip">${activeLevel.tips}</span>
      <span>操作：聚焦地图后可用 WASD/方向键/数字键 1-9 选路 · 点击高亮路口 · 按住 [Space] 轻滑控速卡绿波 · [C] 切换视角 · [R] 重开</span>
    </footer>
  </div>
`;

const resultDialog = document.createElement('dialog');
resultDialog.setAttribute('closedby', 'any');
resultDialog.setAttribute('aria-labelledby', 'res-title');
resultDialog.innerHTML = `
  <h2 id="res-title" style="margin:0 0 4px;font-size:1.24rem">抵达终点</h2>
  <p id="res-subtitle" style="margin:0;color:var(--muted);font-size:0.86rem"></p>
  <div class="career-banner" id="res-career-banner"></div>
  <div class="result-grid" id="res-grid"></div>
  <section class="minimap-section" aria-label="路线对比复盘图">
    <div class="minimap-header">
      <span class="minimap-title">路线对比复盘</span>
      <div class="minimap-legend">
        <span class="minimap-legend-item"><i class="route-swatch player"></i>你的路线</span>
        <span class="minimap-legend-item"><i class="route-swatch auto"></i>无人车</span>
        <span class="minimap-legend-item"><i class="route-swatch optimal"></i>最优线</span>
      </div>
    </div>
    <canvas class="minimap-canvas" id="res-minimap"></canvas>
  </section>
  <form method="dialog" class="result-actions">
    <button class="btn" value="retry" autofocus>再跑一次</button>
    <button class="btn btn-primary" value="next" id="btn-next-level">下一关 →</button>
  </form>
`;
document.body.appendChild(resultDialog);

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const canvasSummary = document.getElementById('canvas-summary')!;
const gameStatusLive = document.getElementById('game-status-live')!;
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
const trackPlayer = document.getElementById('track-player')!;
const trackAuto = document.getElementById('track-auto')!;
const mCoastChip = document.getElementById('m-coast-chip')!;
const barPlayer = document.getElementById('bar-player') as HTMLElement;
const barAuto = document.getElementById('bar-auto') as HTMLElement;
const pctPlayer = document.getElementById('pct-player')!;
const pctAuto = document.getElementById('pct-auto')!;
const levelHeadline = document.getElementById('level-headline')!;
const levelVisTag = document.getElementById('level-vis-tag')!;
const levelCareerTag = document.getElementById('level-career-tag')!;
const levelRivalBadge = document.getElementById('level-rival-badge')!;
const levelTip = document.getElementById('level-tip')!;
const btnCamera = document.getElementById('btn-camera') as HTMLButtonElement;

const SUMMARY_THROTTLE_MS = 2000;
const COAST_COOLDOWN_MS = 800;

let game: GreenWaveGame | null = null;
let lastPlayerPct = 0;
let lastAutoPct = 0;
let lastSummaryWallMs = 0;
let lastSummarySimSec = -Infinity;
let lastSummaryText = '';
let lastCoastAnnounceMs = -Infinity;
let lastAnnouncedMessage = '';
let pendingAnnounceTimer: number | null = null;

function clearPendingAnnouncement(): void {
  if (pendingAnnounceTimer !== null) {
    window.clearTimeout(pendingAnnounceTimer);
    pendingAnnounceTimer = null;
  }
}

function resetAccessibilityProgress(): void {
  clearPendingAnnouncement();
  lastPlayerPct = 0;
  lastAutoPct = 0;
  trackPlayer.setAttribute('aria-valuenow', '0');
  trackPlayer.setAttribute('aria-valuetext', '0%');
  trackAuto.setAttribute('aria-valuenow', '0');
  trackAuto.setAttribute('aria-valuetext', '0%');
}

function announceStatus(message: string, options?: { throttleKey?: 'coast'; cooldownMs?: number }): void {
  const now = performance.now();
  if (options?.throttleKey === 'coast') {
    const cooldown = options.cooldownMs ?? COAST_COOLDOWN_MS;
    if (now - lastCoastAnnounceMs < cooldown) {
      return;
    }
    lastCoastAnnounceMs = now;
  }

  clearPendingAnnouncement();
  if (message === lastAnnouncedMessage && gameStatusLive.textContent === message) {
    gameStatusLive.textContent = '';
    pendingAnnounceTimer = window.setTimeout(() => {
      gameStatusLive.textContent = message;
      pendingAnnounceTimer = null;
    }, 0);
  } else {
    gameStatusLive.textContent = message;
  }
  lastAnnouncedMessage = message;
}

function syncCanvasSummary(force = false, elapsedSec?: number): void {
  if (!game) return;
  const now = performance.now();
  const wallDue = now - lastSummaryWallMs >= SUMMARY_THROTTLE_MS;
  const simDue = elapsedSec !== undefined && Math.abs(elapsedSec - lastSummarySimSec) >= 2;
  if (!force && !wallDue && !simDue) {
    return;
  }
  const next = game.getAccessibleSummary();
  lastSummaryWallMs = now;
  if (elapsedSec !== undefined) {
    lastSummarySimSec = elapsedSec;
  }
  if (next !== lastSummaryText) {
    canvasSummary.textContent = next;
    lastSummaryText = next;
  }
}

function refreshLevelSelectOptions(): void {
  for (const opt of Array.from(levelSelect.options)) {
    const lvl = findLevelById(opt.value);
    if (lvl) {
      opt.textContent = formatLevelOptionLabel(lvl, careerStore.getRecord(lvl.id));
    }
  }
}

function syncCameraButton(mode: CameraMode): void {
  const isFollow = mode === 'follow';
  btnCamera.textContent = isFollow ? '视角：跟随 (C)' : '视角：总览 (C)';
  btnCamera.setAttribute('aria-pressed', String(isFollow));
}

function updateLevelMetaUI(announce = false): void {
  levelHeadline.textContent = activeLevel.title;
  levelVisTag.textContent =
    activeLevel.visibilityRadiusM === null
      ? `视野：全图可见 · 预测 ${activeLevel.predictHorizonSec}s`
      : `视野：雷达迷雾 ${activeLevel.visibilityRadiusM}m · 临场预测 ${activeLevel.predictHorizonSec}s`;
  const rec = careerStore.getRecord(activeLevel.id);
  if (rec) {
    const badges = [
      `生涯最佳 ${rec.bestTimeSec.toFixed(2)}s`,
      rec.won ? '🏆 已跑赢无人车' : '⏱ 尚待跑赢',
      rec.zeroStopMedal ? '⚡ 零刹停金牌' : ''
    ].filter(Boolean);
    levelCareerTag.textContent = badges.join(' · ');
  } else {
    levelCareerTag.textContent = '生涯纪录：尚无完赛成绩';
  }
  const rivalMeta = getRivalArchetypeMeta(activeLevel);
  levelRivalBadge.dataset.archetype = rivalMeta.id;
  levelRivalBadge.textContent = `无人车策略 · ${rivalMeta.label}`;
  levelRivalBadge.title = rivalMeta.description;
  levelTip.textContent = activeLevel.tips;
  refreshLevelSelectOptions();
  levelSelect.value = activeLevel.id;

  const stormTier =
    activeLevel.difficulty >= 4 ? 'heavy' : activeLevel.visibilityRadiusM !== null || activeLevel.difficulty >= 3 ? 'radar' : activeLevel.difficulty >= 2 ? 'moderate' : 'light';
  topBar.dataset.storm = stormTier;
  mStorm.textContent =
    stormTier === 'heavy' ? '暴雨雷达' : stormTier === 'radar' ? '雨雾雷达' : stormTier === 'moderate' ? '夜雨' : '细雨';

  if (game) {
    syncCameraButton(game.getCameraMode());
  }
  syncCanvasSummary(true, 0);
  if (announce) {
    announceStatus(`已切换关卡：${activeLevel.title}`);
  }
}

game = new GreenWaveGame(canvas, activeLevel, {
  onTelemetry(t: LiveTelemetry) {
    mTime.textContent = `${t.elapsedSec.toFixed(1)}s`;
    mSpeed.textContent = `${t.speedKmh} km/h`;
    mCombo.textContent = `${t.greenCombo}`;
    mLoss.textContent = `${t.stopPenaltySec.toFixed(1)}s`;
    const isCoasting = t.coasting && !t.finished;
    mCoastChip.classList.toggle('active', isCoasting);
    mCoastChip.setAttribute('aria-hidden', String(!isCoasting));
    const comboTier = t.finished ? '0' : String(Math.min(3, Math.max(0, t.greenCombo)));
    if (telemetryStrip.dataset.comboTier !== comboTier) {
      telemetryStrip.dataset.comboTier = comboTier;
      chipCombo.dataset.comboTier = comboTier;
    }
    chipSpeed.classList.toggle('coasting', isCoasting);
    chipCombo.classList.toggle('combo-hot', t.greenCombo >= 2 && !t.finished);
    chipCombo.classList.toggle('combo-surge', t.greenCombo >= 4 && !t.finished);
    barPlayer.style.width = `${t.playerProgressPct}%`;
    barAuto.style.width = `${t.autoProgressPct}%`;
    pctPlayer.textContent = `${t.playerProgressPct}%`;
    pctAuto.textContent = `${t.autoProgressPct}%`;

    const playerPct = Math.round(t.playerProgressPct);
    if (playerPct !== lastPlayerPct) {
      lastPlayerPct = playerPct;
      trackPlayer.setAttribute('aria-valuenow', String(playerPct));
      trackPlayer.setAttribute('aria-valuetext', `${playerPct}%`);
    }
    const autoPct = Math.round(t.autoProgressPct);
    if (autoPct !== lastAutoPct) {
      lastAutoPct = autoPct;
      trackAuto.setAttribute('aria-valuenow', String(autoPct));
      trackAuto.setAttribute('aria-valuetext', `${autoPct}%`);
    }

    syncCanvasSummary(false, t.elapsedSec);
  },
  onStatusEvent(event: GameStatusEvent) {
    if (event.type === 'reset') {
      resetAccessibilityProgress();
      lastSummarySimSec = 0;
      syncCanvasSummary(true, 0);
      return;
    }
    if (event.type === 'junction') {
      syncCanvasSummary(true);
      return;
    }
    if (event.type === 'red_stop') {
      announceStatus(`在${event.nodeLabel}遇到红灯刹停，累计刹停 ${event.redStops} 次`);
      return;
    }
    if (event.type === 'green_wave') {
      announceStatus(`绿波连过 ${event.greenCombo} 次，顺利通过${event.nodeLabel}`);
      return;
    }
    if (event.type === 'coast_start') {
      announceStatus('开启轻滑控速模式', { throttleKey: 'coast', cooldownMs: COAST_COOLDOWN_MS });
      return;
    }
    if (event.type === 'coast_end') {
      announceStatus('恢复正常巡航', { throttleKey: 'coast', cooldownMs: COAST_COOLDOWN_MS });
      return;
    }
    if (event.type === 'camera_mode') {
      syncCameraButton(event.mode);
      announceStatus(event.mode === 'follow' ? '已切换为跟随视角' : '已切换为全图总览视角');
    }
  },
  onFinish(summary: FinishSummary) {
    const titleEl = resultDialog.querySelector('#res-title')!;
    const subEl = resultDialog.querySelector('#res-subtitle')!;
    const careerBannerEl = resultDialog.querySelector('#res-career-banner')!;
    const gridEl = resultDialog.querySelector('#res-grid')!;
    const minimapCanvas = resultDialog.querySelector('#res-minimap') as HTMLCanvasElement;

    const careerResult = careerStore.recordRun(summary);

    titleEl.innerHTML = summary.won
      ? '<span aria-hidden="true">🏆</span> 跑赢无人驾驶车！'
      : '<span aria-hidden="true">⏱️</span> 差一点，无人车先一步抵达';
    subEl.textContent = summary.won
      ? `你比无人驾驶快了 ${(summary.autoTimeSec - summary.playerTimeSec).toFixed(2)} 秒，完美诠释老司机绿波直觉！`
      : `无人车耗时 ${summary.autoTimeSec.toFixed(1)}s；尽量避开红灯刹停和拥堵段再试一次！`;

    const badges: string[] = [];
    if (careerResult.skippedDemo) {
      badges.push('<span class="career-badge demo">🤖 AI 示范模式 · 不计入个人生涯纪录</span>');
    } else {
      if (summary.won && summary.redStops === 0) {
        const prefix = careerResult.isNewZeroStopMedal ? '新获：' : '';
        badges.push(`<span class="career-badge medal">⚡ ${prefix}零刹停全绿波金牌</span>`);
      }
      if (careerResult.isNewBest) {
        badges.push(`<span class="career-badge record">🌟 新个人最佳 · ${summary.playerTimeSec.toFixed(2)}s</span>`);
      }
      if (careerResult.isNewWin) {
        badges.push('<span class="career-badge win">🏆 首次跑赢无人车</span>');
      }
      if (badges.length === 0 && careerResult.record) {
        const medalSuffix = careerResult.record.zeroStopMedal ? ' · ⚡已获金牌' : '';
        badges.push(`<span class="career-badge muted">生涯最佳 ${careerResult.record.bestTimeSec.toFixed(2)}s${medalSuffix}</span>`);
      }
    }
    careerBannerEl.innerHTML = badges.join('');

    const rivalMeta = getRivalArchetypeMeta(summary.rivalArchetype);
    gridEl.innerHTML = `
      <div class="result-stat"><small>你的送达时间</small><strong>${summary.playerTimeSec.toFixed(2)}s</strong></div>
      <div class="result-stat"><small class="result-stat-label"><span>无人驾驶对手</span><span class="rival-badge rival-badge-sm" id="res-rival-badge" data-archetype="${rivalMeta.id}" title="${rivalMeta.description}">${rivalMeta.label}</span></small><strong style="color:var(--purple)">${summary.autoTimeSec.toFixed(2)}s</strong></div>
      <div class="result-stat"><small>理论最优参考</small><strong style="color:var(--green)">${summary.optimalTimeSec.toFixed(2)}s</strong></div>
      <div class="result-stat"><small>红灯刹停 / 损耗</small><strong style="color:var(--red)">${summary.redStops} 次 / ${summary.stopPenaltySec}s</strong></div>
    `;
    updateLevelMetaUI(false);
    syncCanvasSummary(true, summary.playerTimeSec);
    if (!resultDialog.open) {
      resultDialog.showModal();
    }
    renderRouteMinimap(minimapCanvas, activeLevel, summary);
  }
});

updateLevelMetaUI(false);

resultDialog.addEventListener('close', () => {
  const val = resultDialog.returnValue;
  resultDialog.returnValue = '';
  if (val === 'next') {
    const idx = levels.findIndex((l) => l.id === activeLevel.id);
    activeLevel = levels[(idx + 1) % levels.length];
    game!.loadLevel(activeLevel);
    updateLevelMetaUI(true);
    canvas.focus({ preventScroll: true });
  } else if (val === 'retry') {
    game!.reset();
    canvas.focus({ preventScroll: true });
  }
});

levelSelect.addEventListener('change', () => {
  const found = findLevelById(levelSelect.value);
  if (found) {
    if (resultDialog.open) resultDialog.close();
    activeLevel = found;
    game!.loadLevel(activeLevel);
    updateLevelMetaUI(true);
  }
});

document.getElementById('btn-restart')!.addEventListener('click', () => {
  if (resultDialog.open) resultDialog.close();
  game!.reset();
});
document.getElementById('btn-demo')!.addEventListener('click', () => {
  if (resultDialog.open) resultDialog.close();
  game!.autoDriveOptimal();
});
btnCamera.addEventListener('click', () => {
  const next = game!.toggleCameraMode();
  syncCameraButton(next);
});
const btnMute = document.getElementById('btn-mute')!;
btnMute.addEventListener('click', () => {
  const next = !game!.getAudio().isMuted();
  game!.getAudio().setMuted(next);
  if (!next) {
    game!.getAudio().unlock();
  }
  btnMute.textContent = next ? '音效：关' : '音效：开';
  btnMute.setAttribute('aria-pressed', String(next));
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
    if (resultDialog.open) resultDialog.close();
    activeLevel = found;
    game!.loadLevel(activeLevel);
    updateLevelMetaUI(true);
    return true;
  },
  reset: () => {
    if (resultDialog.open) resultDialog.close();
    game!.reset();
  },
  autoDriveOptimal: () => game!.autoDriveOptimal(),
  advanceSimulation: (seconds: number) => game!.advanceSimulation(seconds),
  toggleCameraMode: () => {
    const next = game!.toggleCameraMode();
    syncCameraButton(next);
    return next;
  },
  setCameraMode: (mode: CameraMode) => {
    game!.setCameraMode(mode, true);
    syncCameraButton(game!.getCameraMode());
  },
  getSnapshot: () => game!.getSnapshot(),
  getBalanceReport: () => game!.getBalanceReport()
};
