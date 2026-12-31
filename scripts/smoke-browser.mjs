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
    const levels = await page.evaluate(() => window.__GREENWAVE_LAB__.listLevels());
    if (!Array.isArray(levels) || levels.length < 4) {
      throw new Error(`Expected >= 4 levels, got ${JSON.stringify(levels)}`);
    }

    for (const lvl of levels) {
      await page.evaluate((id) => window.__GREENWAVE_LAB__.loadLevel(id), lvl.id);
      await page.evaluate(() => window.__GREENWAVE_LAB__.autoDriveOptimal());
      // Capture mid-race visual screenshot and verify non-blank Canvas
      await page.evaluate(() => window.__GREENWAVE_LAB__.advanceSimulation(6));
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${lvl.id}.png`) });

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
