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
