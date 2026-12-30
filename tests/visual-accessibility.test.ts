import { describe, expect, it } from 'vitest';
import { CONDITION_SPECS } from '../src/sim/physics';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexToRgb(hexA));
  const l2 = relativeLuminance(hexToRgb(hexB));
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

describe('WCAG 2.2 SC 1.4.1 & SC 1.4.11 — Road Visual Signatures and Contrast', () => {
  it('assigns every road condition in CONDITION_SPECS a unique non-color visual signature', () => {
    const entries = Object.entries(CONDITION_SPECS);
    expect(entries.length).toBeGreaterThanOrEqual(5);

    const signatures = new Set<string>();
    for (const [key, spec] of entries) {
      expect(Array.isArray(spec.dashPattern)).toBe(true);
      for (const seg of spec.dashPattern) {
        expect(seg).toBeGreaterThan(0);
      }
      const sig = `dash:${spec.dashPattern.join(',')}|center:${Boolean(spec.centerLine)}`;
      expect(signatures.has(sig), `Duplicate non-color signature for road condition "${key}": ${sig}`).toBe(false);
      signatures.add(sig);
    }

    expect(CONDITION_SPECS.express.dashPattern).toEqual([]);
    expect(CONDITION_SPECS.express.centerLine).toBe(true);
    expect(CONDITION_SPECS.normal.dashPattern).toEqual([]);
    expect(Boolean(CONDITION_SPECS.normal.centerLine)).toBe(false);
    expect(CONDITION_SPECS.narrow.dashPattern).toEqual([6, 5]);
    expect(CONDITION_SPECS.construction.dashPattern).toEqual([14, 8]);
    expect(CONDITION_SPECS.congested.dashPattern).toEqual([3, 4]);
  });

  it('ensures every road condition stroke and fog-of-war skeleton meets >= 3:1 non-text contrast', () => {
    const canvasBg = '#0f1422';
    const roadCasing = '#1b2438';
    const fogSkeleton = '#7284a8';

    for (const [key, spec] of Object.entries(CONDITION_SPECS)) {
      const vsBg = contrastRatio(spec.color, canvasBg);
      const vsCasing = contrastRatio(spec.color, roadCasing);
      expect(vsBg, `${key} (${spec.color}) vs canvas bg ${canvasBg}`).toBeGreaterThanOrEqual(3.0);
      expect(vsCasing, `${key} (${spec.color}) vs road casing ${roadCasing}`).toBeGreaterThanOrEqual(3.0);
    }

    expect(contrastRatio(fogSkeleton, canvasBg)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(fogSkeleton, roadCasing)).toBeGreaterThanOrEqual(3.0);
  });
});
