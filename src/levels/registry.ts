import type { LevelSpec } from '../sim/types';

const levelFiles = import.meta.glob<{ default: LevelSpec }>('./l*.ts', {
  eager: true
});

/**
 * Auto-discovers every level under src/levels/l*.ts.
 * Stitch Loop can drop new levels in src/levels/ with ZERO core edits or merge conflicts.
 */
export function getAllLevels(): LevelSpec[] {
  const levels: LevelSpec[] = [];
  for (const mod of Object.values(levelFiles)) {
    if (mod?.default?.id) {
      levels.push(mod.default);
    }
  }
  return levels.sort((a, b) => a.levelNumber - b.levelNumber || a.id.localeCompare(b.id));
}

export function findLevelById(id: string): LevelSpec | undefined {
  return getAllLevels().find((l) => l.id === id);
}
