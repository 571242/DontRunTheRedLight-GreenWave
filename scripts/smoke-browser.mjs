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

    if (errors.length > 0) {
      throw new Error(`Browser smoke errors:\n${errors.join('\n')}`);
    }
    console.log('ALL GREENWAVE FULL-RACE BROWSER SMOKE CHECKS PASSED!');
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
