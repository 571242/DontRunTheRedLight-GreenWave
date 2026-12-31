import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const PORT = 4174;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const SCREENSHOT_DIR = path.resolve('test-results', 'screenshots');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await wait(250);
  }
  throw new Error(`Preview server did not start at ${url}`);
}

async function main() {
  const viteBin = path.resolve('node_modules', 'vite', 'bin', 'vite.js');
  const server = spawn(
    process.execPath,
    [viteBin, 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    { stdio: 'pipe' }
  );

  let browser;
  try {
    await waitForServer(BASE_URL);
    try {
      browser = await chromium.launch({ headless: true });
    } catch {
      try {
        browser = await chromium.launch({ headless: true, channel: 'msedge' });
      } catch {
        browser = await chromium.launch({ headless: true, channel: 'chrome' });
      }
    }

    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(`CONSOLE_ERROR: ${msg.text()}`);
      }
    });
    page.on('requestfailed', (req) => {
      errors.push(`REQUEST_FAILED: ${req.url()} (${req.failure()?.errorText || 'unknown'})`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        errors.push(`HTTP_${res.status()}: ${res.url()}`);
      }
    });

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    // Accessibility & semantic HUD assertions
    const a11yInitial = await page.evaluate(() => {
      const canvas = document.getElementById('game-canvas');
      const summary = document.getElementById('canvas-summary');
      const live = document.getElementById('game-status-live');
      const h1s = Array.from(document.querySelectorAll('h1'));
      const levelHeadline = document.getElementById('level-headline');
      const resTitle = document.getElementById('res-title');
      const trackPlayer = document.getElementById('track-player');
      const trackAuto = document.getElementById('track-auto');
      const btnMute = document.getElementById('btn-mute');
      const legend = document.querySelector('.legend-card');
      const legendItems = legend ? Array.from(legend.querySelectorAll('li')) : [];
      const legendSwatches = Array.from(document.querySelectorAll('.legend-card svg.legend-swatch'));
      const brandEmoji = document.querySelector('.brand-title span[aria-hidden="true"]');

      return {
        canvasRole: canvas?.getAttribute('role'),
        canvasLabel: canvas?.getAttribute('aria-label'),
        canvasDescribedBy: canvas?.getAttribute('aria-describedby'),
        canvasFallbackText: canvas?.textContent?.trim() ?? '',
        summaryClass: summary?.className ?? '',
        summaryText: summary?.textContent?.trim() ?? '',
        liveRole: live?.getAttribute('role'),
        livePolite: live?.getAttribute('aria-live'),
        liveAtomic: live?.getAttribute('aria-atomic'),
        h1Count: h1s.length,
        levelHeadlineTag: levelHeadline?.tagName,
        resTitleTag: resTitle?.tagName,
        trackPlayerRole: trackPlayer?.getAttribute('role'),
        trackPlayerMin: trackPlayer?.getAttribute('aria-valuemin'),
        trackPlayerMax: trackPlayer?.getAttribute('aria-valuemax'),
        trackPlayerNow: trackPlayer?.getAttribute('aria-valuenow'),
        trackPlayerText: trackPlayer?.getAttribute('aria-valuetext'),
        trackPlayerLabelledBy: trackPlayer?.getAttribute('aria-labelledby'),
        trackAutoRole: trackAuto?.getAttribute('role'),
        trackAutoLabelledBy: trackAuto?.getAttribute('aria-labelledby'),
        mutePressed: btnMute?.getAttribute('aria-pressed'),
        legendTag: legend?.tagName,
        legendLabel: legend?.getAttribute('aria-label'),
        legendItemCount: legendItems.length,
        allLegendSwatchesHidden: legendSwatches.length > 0 && legendSwatches.every((el) => el.getAttribute('aria-hidden') === 'true'),
        hasHiddenBrandEmoji: Boolean(brandEmoji)
      };
    });

    if (
      a11yInitial.canvasRole !== 'img' ||
      a11yInitial.canvasLabel !== '绿波竞速实时路网地图' ||
      a11yInitial.canvasDescribedBy !== 'canvas-summary' ||
      a11yInitial.canvasFallbackText.length === 0
    ) {
      throw new Error(`Canvas accessibility attributes invalid: ${JSON.stringify(a11yInitial)}`);
    }
    if (!a11yInitial.summaryClass.includes('sr-only') || a11yInitial.summaryText.length === 0) {
      throw new Error(`Canvas summary invalid: ${JSON.stringify(a11yInitial)}`);
    }
    if (
      a11yInitial.liveRole !== 'status' ||
      a11yInitial.livePolite !== 'polite' ||
      a11yInitial.liveAtomic !== 'true'
    ) {
      throw new Error(`Live region attributes invalid: ${JSON.stringify(a11yInitial)}`);
    }
    if (a11yInitial.h1Count !== 1 || a11yInitial.levelHeadlineTag !== 'H2' || a11yInitial.resTitleTag !== 'H2') {
      throw new Error(`Heading hierarchy invalid: ${JSON.stringify(a11yInitial)}`);
    }
    if (
      a11yInitial.trackPlayerRole !== 'progressbar' ||
      a11yInitial.trackPlayerMin !== '0' ||
      a11yInitial.trackPlayerMax !== '100' ||
      a11yInitial.trackPlayerNow !== '0' ||
      a11yInitial.trackPlayerText !== '0%' ||
      a11yInitial.trackPlayerLabelledBy !== 'label-player' ||
      a11yInitial.trackAutoRole !== 'progressbar' ||
      a11yInitial.trackAutoLabelledBy !== 'label-auto'
    ) {
      throw new Error(`Progressbar ARIA attributes invalid: ${JSON.stringify(a11yInitial)}`);
    }
    if (a11yInitial.mutePressed !== 'false') {
      throw new Error(`Expected #btn-mute aria-pressed="false", got ${a11yInitial.mutePressed}`);
    }
    if (
      a11yInitial.legendTag !== 'UL' ||
      a11yInitial.legendLabel !== '路况图例' ||
      a11yInitial.legendItemCount < 5 ||
      !a11yInitial.allLegendSwatchesHidden ||
      !a11yInitial.hasHiddenBrandEmoji
    ) {
      throw new Error(`Legend or decorative icon a11y invalid: ${JSON.stringify(a11yInitial)}`);
    }

    // Verify #btn-mute aria-pressed toggling
    await page.click('#btn-mute');
    const muteAfterFirstClick = await page.getAttribute('#btn-mute', 'aria-pressed');
    await page.click('#btn-mute');
    const muteAfterSecondClick = await page.getAttribute('#btn-mute', 'aria-pressed');
    if (muteAfterFirstClick !== 'true' || muteAfterSecondClick !== 'false') {
      throw new Error(`#btn-mute aria-pressed did not toggle properly: ${muteAfterFirstClick} -> ${muteAfterSecondClick}`);
    }

    // Verify coasting live announcement via Space keydown/keyup when canvas is focused
    await page.focus('#game-canvas');
    await page.keyboard.down('Space');
    const liveOnCoast = await page.textContent('#game-status-live');
    await page.keyboard.up('Space');
    if (!liveOnCoast || !liveOnCoast.includes('轻滑控速')) {
      throw new Error(`Expected coasting live status announcement, got: ${JSON.stringify(liveOnCoast)}`);
    }

    const levels = await page.evaluate(() => window.__GREENWAVE_LAB__.listLevels());
    if (!Array.isArray(levels) || levels.length < 4) {
      throw new Error(`Expected >= 4 levels, got ${JSON.stringify(levels)}`);
    }

    let observedGameplayLiveEvent = false;

    for (const lvl of levels) {
      await page.evaluate((id) => window.__GREENWAVE_LAB__.loadLevel(id), lvl.id);
      const liveAfterLevelSwitch = await page.textContent('#game-status-live');
      if (!liveAfterLevelSwitch || !liveAfterLevelSwitch.includes(lvl.title)) {
        throw new Error(`Expected live region level announcement for ${lvl.id}, got: ${JSON.stringify(liveAfterLevelSwitch)}`);
      }
      const summaryStart = await page.textContent('#canvas-summary');
      if (!summaryStart || !summaryStart.includes(lvl.title)) {
        throw new Error(`Expected #canvas-summary to include level title for ${lvl.id}, got: ${JSON.stringify(summaryStart)}`);
      }

      await page.evaluate(() => window.__GREENWAVE_LAB__.autoDriveOptimal());
      // Capture mid-race visual screenshot and verify non-blank Canvas
      await page.evaluate(() => window.__GREENWAVE_LAB__.advanceSimulation(6));
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${lvl.id}.png`) });

      const midA11y = await page.evaluate(() => ({
        playerNow: Number(document.getElementById('track-player')?.getAttribute('aria-valuenow') ?? '0'),
        playerText: document.getElementById('track-player')?.getAttribute('aria-valuetext') ?? '',
        summary: document.getElementById('canvas-summary')?.textContent ?? ''
      }));
      if (midA11y.playerNow <= 0 || midA11y.playerText !== `${midA11y.playerNow}%`) {
        throw new Error(`Progressbar aria-valuenow/valuetext did not update on ${lvl.id}: ${JSON.stringify(midA11y)}`);
      }

      const canvasOk = await page.evaluate(() => {
        const canvas = document.querySelector('canvas');
        if (!canvas) return false;
        const tmp = document.createElement('canvas');
        tmp.width = 64;
        tmp.height = 36;
        const ctx = tmp.getContext('2d');
        if (!ctx) return false;
        ctx.drawImage(canvas, 0, 0, 64, 36);
        const data = ctx.getImageData(0, 0, 64, 36).data;
        let minLum = 255;
        let maxLum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (lum < minLum) minLum = lum;
          if (lum > maxLum) maxLum = lum;
        }
        return maxLum - minLum > 8;
      });
      if (!canvasOk) {
        throw new Error(`Level ${lvl.id} rendered a blank/flat canvas`);
      }

      // Verify WCAG 2.2 SC 1.4.1 legend SVG swatches and SC 1.4.11 computed control/track contrast
      const a11yReport = await page.evaluate(() => {
        function parseCssColor(str) {
          const m = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
          if (!m) return null;
          return {
            r: Number(m[1]),
            g: Number(m[2]),
            b: Number(m[3]),
            a: m[4] === undefined ? 1 : Number(m[4])
          };
        }

        function composite(fg, bg) {
          const a = fg.a;
          return {
            r: fg.r * a + bg.r * (1 - a),
            g: fg.g * a + bg.g * (1 - a),
            b: fg.b * a + bg.b * (1 - a),
            a: 1
          };
        }

        function luminance(c) {
          const [r, g, b] = [c.r, c.g, c.b].map((v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }

        function contrast(c1, c2) {
          const l1 = luminance(c1);
          const l2 = luminance(c2);
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        }

        const pageBg = parseCssColor(getComputedStyle(document.body).backgroundColor) || { r: 12, g: 16, b: 28, a: 1 };
        const topBar = document.querySelector('.top-bar');
        const topBarBg = composite(parseCssColor(getComputedStyle(topBar).backgroundColor), pageBg);

        const raceCard = document.querySelector('.race-card');
        const raceCardBg = composite(parseCssColor(getComputedStyle(raceCard).backgroundColor), pageBg);

        const selectEl = document.querySelector('.level-select');
        const selectStyle = getComputedStyle(selectEl);
        const selectBorder = composite(parseCssColor(selectStyle.borderTopColor), topBarBg);
        const selectBg = composite(parseCssColor(selectStyle.backgroundColor), topBarBg);

        const btnEl = document.querySelector('.top-bar .btn');
        const btnStyle = getComputedStyle(btnEl);
        const btnBorder = composite(parseCssColor(btnStyle.borderTopColor), topBarBg);
        const btnBg = composite(parseCssColor(btnStyle.backgroundColor), topBarBg);

        const trackEl = document.querySelector('.bar-track');
        const trackStyle = getComputedStyle(trackEl);
        const trackBorder = composite(parseCssColor(trackStyle.borderTopColor), raceCardBg);
        const trackBg = composite(parseCssColor(trackStyle.backgroundColor), raceCardBg);

        const playerFill = composite(
          parseCssColor(getComputedStyle(document.querySelector('.bar-fill.player')).backgroundColor),
          trackBg
        );
        const autoFill = composite(
          parseCssColor(getComputedStyle(document.querySelector('.bar-fill.auto')).backgroundColor),
          trackBg
        );

        const legendDots = document.querySelectorAll('.legend-card .legend-dot').length;
        const swatches = Array.from(document.querySelectorAll('.legend-card svg.legend-swatch'));
        const swatchSignatures = swatches.map((svg) => {
          const lines = Array.from(svg.querySelectorAll('line'));
          const main = lines[0];
          return {
            cond: svg.getAttribute('data-condition') || '',
            ariaHidden: svg.getAttribute('aria-hidden'),
            stroke: main ? main.getAttribute('stroke') : '',
            dash: main ? main.getAttribute('stroke-dasharray') || '' : '',
            lineCount: lines.length
          };
        });

        return {
          legendDots,
          swatchCount: swatches.length,
          swatchSignatures,
          contrasts: {
            selectBorderVsTopBar: contrast(selectBorder, topBarBg),
            selectBorderVsSelectBg: contrast(selectBorder, selectBg),
            btnBorderVsTopBar: contrast(btnBorder, topBarBg),
            btnBorderVsBtnBg: contrast(btnBorder, btnBg),
            trackBorderVsRaceCard: contrast(trackBorder, raceCardBg),
            trackBorderVsTrackBg: contrast(trackBorder, trackBg),
            playerFillVsTrackBg: contrast(playerFill, trackBg),
            autoFillVsTrackBg: contrast(autoFill, trackBg)
          }
        };
      });

      if (a11yReport.legendDots !== 0) {
        throw new Error(`Level ${lvl.id} still renders ${a11yReport.legendDots} legacy .legend-dot elements`);
      }
      if (a11yReport.swatchCount !== 5) {
        throw new Error(`Level ${lvl.id} expected 5 legend SVG swatches, got ${a11yReport.swatchCount}`);
      }
      const uniqueSwatchSigs = new Set(
        a11yReport.swatchSignatures.map((s) => `${s.dash}|lines:${s.lineCount}`)
      );
      if (uniqueSwatchSigs.size !== 5) {
        throw new Error(
          `Level ${lvl.id} legend SVG swatches do not have 5 unique non-color patterns: ${JSON.stringify(a11yReport.swatchSignatures)}`
        );
      }
      for (const sw of a11yReport.swatchSignatures) {
        if (sw.ariaHidden !== 'true') {
          throw new Error(`Level ${lvl.id} legend SVG swatch ${sw.cond} missing aria-hidden="true"`);
        }
      }
      for (const [metric, ratio] of Object.entries(a11yReport.contrasts)) {
        if (!Number.isFinite(ratio) || ratio < 3.0) {
          throw new Error(`Level ${lvl.id} failed WCAG 1.4.11 contrast for ${metric}: ${ratio.toFixed(2)}:1 (< 3.0:1)`);
        }
      }

      // Deterministically simulate full race to completion using production driving kernel
      await page.evaluate(() => window.__GREENWAVE_LAB__.advanceSimulation(220));
      const snap = await page.evaluate(() => window.__GREENWAVE_LAB__.getSnapshot());
      const report = await page.evaluate(() => window.__GREENWAVE_LAB__.getBalanceReport());

      const finishA11y = await page.evaluate(() => ({
        liveText: document.getElementById('game-status-live')?.textContent ?? '',
        summaryText: document.getElementById('canvas-summary')?.textContent ?? '',
        playerNow: document.getElementById('track-player')?.getAttribute('aria-valuenow'),
        resEmojiHidden: Boolean(document.querySelector('#res-title span[aria-hidden="true"]'))
      }));
      if (finishA11y.liveText.includes('绿波连过') || finishA11y.liveText.includes('红灯刹停')) {
        observedGameplayLiveEvent = true;
      }
      if (finishA11y.playerNow !== '100' || !finishA11y.summaryText.includes('已抵达终点') || !finishA11y.resEmojiHidden) {
        throw new Error(`Finish accessibility state invalid on ${lvl.id}: ${JSON.stringify(finishA11y)}`);
      }

      // Close result dialog between levels, leaving the final race's modal open for modal shortcut verification
      if (lvl.id !== levels[levels.length - 1].id) {
        await page.evaluate(() => {
          const dlg = document.querySelector('dialog');
          if (dlg && dlg.open) dlg.close();
        });
      }

      if (errors.length > 0) {
        throw new Error(`Browser smoke errors on ${lvl.id}:\n${errors.join('\n')}`);
      }
      if (!report.passed) {
        throw new Error(`Level ${lvl.id} failed balance gate: ${JSON.stringify(report)}`);
      }
      if (!snap.finished || !snap.won) {
        throw new Error(`Level ${lvl.id} optimal replay failed to win live race: snap=${JSON.stringify(snap)}`);
      }
      const lastNode = Array.isArray(snap.playerPath) ? snap.playerPath[snap.playerPath.length - 1] : null;
      if (lastNode !== lvl.destinationId) {
        throw new Error(`Level ${lvl.id} ended at ${lastNode}, expected ${lvl.destinationId}`);
      }

      console.log(
        `PASS ${lvl.id} | live=${snap.elapsedSec}s vs Auto=${report.tAuto}s (won=${snap.won}, +${report.beatAutoMarginPct}%) | vs Naive=+${report.detourGainPct}% | fog=${lvl.visibilityRadiusM ?? 'FULL'}`
      );
    }

    if (!observedGameplayLiveEvent) {
      throw new Error('Expected at least one green-wave or red-stop live status announcement across levels');
    }

    // Keyboard scoping, deterministic branch selection, and :focus-visible checks
    // 1) Modal dialog is open after the final race finished above
    const modalOpen = await page.evaluate(() => Boolean(document.querySelector('dialog')?.open));
    if (!modalOpen) {
      throw new Error('Expected result dialog to be open after finishing race');
    }
    await page.keyboard.press('KeyR');
    const snapAfterModalR = await page.evaluate(() => window.__GREENWAVE_LAB__.getSnapshot());
    if (!snapAfterModalR.finished) {
      throw new Error('Pressing R while result modal is open should not reset the finished run');
    }
    const retryBtnFocused = await page.evaluate(() => {
      const btn = document.querySelector('dialog button[value="retry"]');
      if (btn instanceof HTMLElement) btn.focus();
      return document.activeElement === btn;
    });
    if (!retryBtnFocused) {
      throw new Error('Could not focus modal retry button');
    }
    await page.keyboard.press('Space');
    await page
      .waitForFunction(
        () => !document.querySelector('dialog')?.open && !window.__GREENWAVE_LAB__.getSnapshot().finished,
        { timeout: 2000 }
      )
      .catch(() => {});
    const afterModalSpace = await page.evaluate(() => ({
      modalOpen: Boolean(document.querySelector('dialog')?.open),
      activeId: document.activeElement?.id ?? null,
      snap: window.__GREENWAVE_LAB__.getSnapshot()
    }));
    if (afterModalSpace.modalOpen) {
      throw new Error('Pressing Space on focused modal retry button did not close result dialog');
    }
    if (afterModalSpace.snap.finished) {
      throw new Error('Pressing Space on focused modal retry button did not reset the run');
    }
    if (afterModalSpace.activeId !== 'game-canvas') {
      throw new Error(`Expected focus to return to #game-canvas after closing modal, got ${afterModalSpace.activeId}`);
    }

    // 2) Header button (#btn-mute): :focus-visible outline, native Space activation, and R isolation
    await page.evaluate((id) => {
      window.__GREENWAVE_LAB__.loadLevel(id);
      window.__GREENWAVE_LAB__.autoDriveOptimal();
      window.__GREENWAVE_LAB__.advanceSimulation(3);
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }, levels[0].id);

    let focusedId = null;
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      focusedId = await page.evaluate(() => document.activeElement?.id ?? null);
      if (focusedId === 'btn-mute') break;
    }
    if (focusedId !== 'btn-mute') {
      throw new Error(`Expected Tab navigation to reach #btn-mute, ended at ${focusedId}`);
    }

    const muteFocusStyle = await page.evaluate(() => {
      const el = document.getElementById('btn-mute');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        focusVisible: el.matches(':focus-visible'),
        outlineStyle: cs.outlineStyle,
        outlineWidth: parseFloat(cs.outlineWidth),
        outlineColor: cs.outlineColor
      };
    });
    if (
      !muteFocusStyle ||
      !muteFocusStyle.focusVisible ||
      muteFocusStyle.outlineStyle === 'none' ||
      muteFocusStyle.outlineWidth < 2
    ) {
      throw new Error(`Expected visible :focus-visible outline on #btn-mute, got ${JSON.stringify(muteFocusStyle)}`);
    }

    const muteTextBefore = await page.locator('#btn-mute').textContent();
    await page.keyboard.press('Space');
    const muteTextAfter = await page.locator('#btn-mute').textContent();
    if (muteTextBefore === muteTextAfter) {
      throw new Error(`Expected Space on focused #btn-mute to toggle mute label, stayed "${muteTextBefore}"`);
    }
    await page.keyboard.press('Space');

    const elapsedBeforeMuteR = await page.evaluate(() => window.__GREENWAVE_LAB__.getSnapshot().elapsedSec);
    await page.keyboard.press('KeyR');
    const elapsedAfterMuteR = await page.evaluate(() => window.__GREENWAVE_LAB__.getSnapshot().elapsedSec);
    if (elapsedAfterMuteR < elapsedBeforeMuteR) {
      throw new Error(
        `Pressing R while #btn-mute has focus should not reset run (before=${elapsedBeforeMuteR}, after=${elapsedAfterMuteR})`
      );
    }

    // 3) Canvas (#game-canvas): Tab focus, :focus-visible inset outline, Digit1, Space+blur, and KeyR
    await page.keyboard.press('Tab');
    const canvasFocusedId = await page.evaluate(() => document.activeElement?.id ?? null);
    if (canvasFocusedId !== 'game-canvas') {
      throw new Error(`Expected Tab from #btn-mute to focus #game-canvas, got ${canvasFocusedId}`);
    }

    const canvasFocusStyle = await page.evaluate(() => {
      const el = document.getElementById('game-canvas');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        focusVisible: el.matches(':focus-visible'),
        outlineStyle: cs.outlineStyle,
        outlineWidth: parseFloat(cs.outlineWidth),
        outlineOffset: parseFloat(cs.outlineOffset)
      };
    });
    if (
      !canvasFocusStyle ||
      !canvasFocusStyle.focusVisible ||
      canvasFocusStyle.outlineStyle === 'none' ||
      canvasFocusStyle.outlineWidth < 3 ||
      canvasFocusStyle.outlineOffset >= 0
    ) {
      throw new Error(
        `Expected visible inset :focus-visible outline on #game-canvas, got ${JSON.stringify(canvasFocusStyle)}`
      );
    }

    await page.evaluate((id) => window.__GREENWAVE_LAB__.loadLevel(id), levels[0].id);
    await page.keyboard.press('Digit1');
    const snapAfterDigit1 = await page.evaluate(() => window.__GREENWAVE_LAB__.getSnapshot());
    if (!snapAfterDigit1.queuedNextNodeId && !snapAfterDigit1.targetNodeId) {
      throw new Error(`Expected Digit1 on focused #game-canvas to select a branch, got ${JSON.stringify(snapAfterDigit1)}`);
    }

    await page.keyboard.down('Space');
    const snapCoasting = await page.evaluate(() => window.__GREENWAVE_LAB__.getSnapshot());
    if (!snapCoasting.coasting) {
      throw new Error('Expected holding Space on focused #game-canvas to engage coasting');
    }
    await page.keyboard.press('Shift+Tab');
    const afterBlurCoast = await page.evaluate(() => ({
      activeId: document.activeElement?.id ?? null,
      coasting: window.__GREENWAVE_LAB__.getSnapshot().coasting
    }));
    await page.keyboard.up('Space');
    if (afterBlurCoast.activeId === 'game-canvas') {
      throw new Error('Expected Shift+Tab to move focus off #game-canvas without a focus trap');
    }
    if (afterBlurCoast.coasting) {
      throw new Error('Expected blurring #game-canvas to clear coasting state');
    }

    await page.keyboard.press('Tab');
    await page.evaluate(() => window.__GREENWAVE_LAB__.advanceSimulation(3));
    const elapsedBeforeCanvasR = await page.evaluate(() => window.__GREENWAVE_LAB__.getSnapshot().elapsedSec);
    await page.keyboard.press('KeyR');
    const elapsedAfterCanvasR = await page.evaluate(() => window.__GREENWAVE_LAB__.getSnapshot().elapsedSec);
    if (elapsedAfterCanvasR >= elapsedBeforeCanvasR) {
      throw new Error(
        `Expected KeyR on focused #game-canvas to reset run (before=${elapsedBeforeCanvasR}, after=${elapsedAfterCanvasR})`
      );
    }

    // Verify reset returns progressbar aria-valuenow to 0
    await page.evaluate(() => window.__GREENWAVE_LAB__.reset());
    const afterResetNow = await page.getAttribute('#track-player', 'aria-valuenow');
    if (afterResetNow !== '0') {
      throw new Error(`Expected #track-player aria-valuenow="0" after reset, got ${afterResetNow}`);
    }

    if (errors.length > 0) {
      throw new Error(`Browser smoke errors:\n${errors.join('\n')}`);
    }
    console.log('ALL GREENWAVE FULL-RACE + KEYBOARD/FOCUS BROWSER SMOKE CHECKS PASSED!');
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
