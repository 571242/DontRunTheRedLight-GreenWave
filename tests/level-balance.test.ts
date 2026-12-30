import { describe, expect, it } from 'vitest';
import { getAllLevels } from '../src/levels/registry';
import { CONDITION_SPECS, VEHICLE_PHYSICS, simulateEdgeTraversal } from '../src/sim/physics';
import { computeAutonomousRivalRun, evaluateLevelBalance, simulatePath } from '../src/sim/solver';

describe('Protected Physics & Anti-Cheating Referee Invariants', () => {
  it('enforces real stop-and-go penalty, fair AutoCab competitiveness, and road-condition speed hierarchy', () => {
    // Prevents weakening physics or nerfing AutoCab during src/sim/** refactors
    expect(VEHICLE_PHYSICS.autoCabSpeedFactor).toBeGreaterThanOrEqual(0.9);
    expect(VEHICLE_PHYSICS.autoCabSpeedFactor).toBeLessThanOrEqual(1.0);
    expect(VEHICLE_PHYSICS.stopLaunchDelaySec).toBeGreaterThanOrEqual(0.6);
    expect(VEHICLE_PHYSICS.maxAccelMps2).toBeGreaterThanOrEqual(3.5);
    expect(VEHICLE_PHYSICS.maxAccelMps2).toBeLessThanOrEqual(9.0);
    expect(VEHICLE_PHYSICS.comfortDecelMps2).toBeGreaterThanOrEqual(6.0);

    expect(CONDITION_SPECS.express.defaultSpeedMps).toBeGreaterThan(CONDITION_SPECS.normal.defaultSpeedMps);
    expect(CONDITION_SPECS.normal.defaultSpeedMps).toBeGreaterThan(CONDITION_SPECS.narrow.defaultSpeedMps);
    expect(CONDITION_SPECS.narrow.defaultSpeedMps).toBeGreaterThan(CONDITION_SPECS.construction.defaultSpeedMps);
    expect(CONDITION_SPECS.construction.defaultSpeedMps).toBeGreaterThan(CONDITION_SPECS.congested.defaultSpeedMps);

    // Verify red light genuinely causes a stop and meaningful delay compared to open green
    const a = { id: 'a', x: 0, y: 0 };
    const bGreen = { id: 'b', x: 160, y: 0, signal: { greenSec: 40, redSec: 5, offsetSec: 0 } };
    const bRed = { id: 'b', x: 160, y: 0, signal: { greenSec: 2, redSec: 18, offsetSec: 2 } };
    const edge = { id: 'e', from: 'a', to: 'b', condition: 'normal' as const };
    const greenRun = simulateEdgeTraversal(a, bGreen, edge, 0, 14);
    const redRun = simulateEdgeTraversal(a, bRed, edge, 0, 14);
    expect(greenRun.stoppedAtRed).toBe(false);
    expect(redRun.stoppedAtRed).toBe(true);
    expect(redRun.exitTimeSec - greenRun.exitTimeSec).toBeGreaterThanOrEqual(3.0);
  });
});

describe('DontRunTheRedLight GreenWave — Anti-Mediocrity Balance Gate', () => {
  const levels = getAllLevels();

  it('auto-discovers at least 4 progressive levels with unique IDs, unique numbers, and baseline seeds intact', () => {
    expect(levels.length).toBeGreaterThanOrEqual(4);
    const ids = levels.map((l) => l.id);
    const nums = levels.map((l) => l.levelNumber);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(nums).size).toBe(nums.length);
    expect(ids).toContain('l01_grayport_first_night');
    expect(ids).toContain('l02_neon_jam_loop');
    expect(ids).toContain('l03_construction_fog');
    expect(ids).toContain('l04_rainstorm_blackout');
  });

  for (const level of levels) {
    describe(`Level ${level.levelNumber}: ${level.id} (${level.title})`, () => {
      it('is connected, replays optimal route fairly, beats AutoCab >= 5%, and beats naive shortest >= 6%', () => {
        const report = evaluateLevelBalance(level);
        expect(report.connected).toBe(true);
        expect(report.reasons).toEqual([]);
        expect(report.passed).toBe(true);

        // Independently replay optimal & AutoCab routes with raw unrounded timings
        const replayOpt = simulatePath(level, report.optimalPath, {
          speedFactor: 1.0,
          smartCoast: report.optimalUseCoast
        });
        const replayAuto = computeAutonomousRivalRun(level);
        expect(replayOpt.nodeIds[0]).toBe(level.originId);
        expect(replayOpt.nodeIds[replayOpt.nodeIds.length - 1]).toBe(level.destinationId);
        expect(Number.isFinite(replayOpt.totalTimeSec)).toBe(true);

        const rawAutoMargin = (replayAuto.totalTimeSec - replayOpt.totalTimeSec) / replayAuto.totalTimeSec;
        const rawNaiveGain = (report.tNaive - replayOpt.totalTimeSec) / report.tNaive;
        expect(rawAutoMargin).toBeGreaterThanOrEqual(0.05);
        expect(rawNaiveGain).toBeGreaterThanOrEqual(0.06);
      });

      it('has valid visibility progression metadata and design notes', () => {
        if (level.visibilityRadiusM !== null) {
          expect(level.visibilityRadiusM).toBeGreaterThanOrEqual(80);
        }
        if (level.difficulty >= 3) {
          expect(level.visibilityRadiusM).not.toBeNull();
          expect(level.visibilityRadiusM!).toBeLessThanOrEqual(260);
        }
        expect(level.designNotes.trim().length).toBeGreaterThanOrEqual(15);
      });
    });
  }
});
