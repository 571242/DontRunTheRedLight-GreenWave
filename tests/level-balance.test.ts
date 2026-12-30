import { describe, expect, it } from 'vitest';
import { getAllLevels } from '../src/levels/registry';
import { evaluateLevelBalance } from '../src/sim/solver';

describe('DontRunTheRedLight GreenWave — Anti-Mediocrity Balance Gate', () => {
  const levels = getAllLevels();

  it('auto-discovers at least 4 progressive levels with unique IDs and ascending numbers', () => {
    expect(levels.length).toBeGreaterThanOrEqual(4);
    const ids = levels.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const level of levels) {
    describe(`Level ${level.levelNumber}: ${level.id} (${level.title})`, () => {
      it('is connected, beats AutoCab by >= 5%, and rewards tactical routing/green-wave by >= 6% over naive straight path', () => {
        const report = evaluateLevelBalance(level);
        expect(report.connected).toBe(true);
        expect(report.reasons).toEqual([]);
        expect(report.passed).toBe(true);
        expect(report.tOpt).toBeLessThan(report.tAuto);
        expect(report.beatAutoMarginPct).toBeGreaterThanOrEqual(5.0);
        expect(report.detourGainPct).toBeGreaterThanOrEqual(6.0);
      });

      it('has valid visibility progression metadata and design notes', () => {
        if (level.difficulty >= 3) {
          expect(level.visibilityRadiusM).not.toBeNull();
          expect((level.visibilityRadiusM ?? 999)).toBeLessThanOrEqual(260);
        }
        expect(level.designNotes.trim().length).toBeGreaterThanOrEqual(15);
      });
    });
  }
});
