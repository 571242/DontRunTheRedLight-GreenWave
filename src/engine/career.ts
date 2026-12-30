import type { FinishSummary } from './game';

export const CAREER_STORAGE_KEY = 'greenwave_career_v1';
const CAREER_SCHEMA_VERSION = 1;

export interface LevelCareerRecord {
  bestTimeSec: number;
  won: boolean;
  zeroStopMedal: boolean;
}

interface CareerStorePayload {
  version: typeof CAREER_SCHEMA_VERSION;
  levels: Record<string, LevelCareerRecord>;
}

export interface CareerUpdateResult {
  saved: boolean;
  skippedDemo: boolean;
  storagePersisted: boolean;
  isNewBest: boolean;
  isNewWin: boolean;
  isNewZeroStopMedal: boolean;
  record: LevelCareerRecord | null;
}

function isValidRecord(value: unknown): value is LevelCareerRecord {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.bestTimeSec === 'number' &&
    Number.isFinite(rec.bestTimeSec) &&
    rec.bestTimeSec > 0 &&
    typeof rec.won === 'boolean' &&
    typeof rec.zeroStopMedal === 'boolean'
  );
}

function parsePayload(raw: string | null): Record<string, LevelCareerRecord> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const obj = parsed as Record<string, unknown>;
    if (obj.version !== CAREER_SCHEMA_VERSION || !obj.levels || typeof obj.levels !== 'object') {
      return {};
    }
    const clean: Record<string, LevelCareerRecord> = {};
    for (const [levelId, entry] of Object.entries(obj.levels as Record<string, unknown>)) {
      if (typeof levelId === 'string' && levelId.length > 0 && isValidRecord(entry)) {
        clean[levelId] = {
          bestTimeSec: Number(entry.bestTimeSec.toFixed(2)),
          won: entry.won,
          zeroStopMedal: entry.zeroStopMedal
        };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function safeGetStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export class CareerStore {
  private records: Record<string, LevelCareerRecord> = {};

  constructor(private readonly storageKey: string = CAREER_STORAGE_KEY) {
    this.records = this.loadFromStorage();
  }

  private loadFromStorage(): Record<string, LevelCareerRecord> {
    try {
      const storage = safeGetStorage();
      if (!storage) return {};
      const raw = storage.getItem(this.storageKey);
      return parsePayload(raw);
    } catch {
      return {};
    }
  }

  private saveToStorage(): boolean {
    try {
      const storage = safeGetStorage();
      if (!storage) return false;
      const payload: CareerStorePayload = {
        version: CAREER_SCHEMA_VERSION,
        levels: this.records
      };
      storage.setItem(this.storageKey, JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public getRecord(levelId: string): LevelCareerRecord | null {
    const rec = this.records[levelId];
    return rec ? { ...rec } : null;
  }

  public getAllRecords(): Record<string, LevelCareerRecord> {
    const out: Record<string, LevelCareerRecord> = {};
    for (const [id, rec] of Object.entries(this.records)) {
      out[id] = { ...rec };
    }
    return out;
  }

  public recordRun(
    summary: Pick<FinishSummary, 'levelId' | 'playerTimeSec' | 'won' | 'redStops' | 'isDemoRun'>
  ): CareerUpdateResult {
    const existing = this.records[summary.levelId] ?? null;

    if (summary.isDemoRun) {
      return {
        saved: false,
        skippedDemo: true,
        storagePersisted: false,
        isNewBest: false,
        isNewWin: false,
        isNewZeroStopMedal: false,
        record: existing ? { ...existing } : null
      };
    }

    const timeSec = Number(summary.playerTimeSec.toFixed(2));
    if (!Number.isFinite(timeSec) || timeSec <= 0) {
      return {
        saved: false,
        skippedDemo: false,
        storagePersisted: false,
        isNewBest: false,
        isNewWin: false,
        isNewZeroStopMedal: false,
        record: existing ? { ...existing } : null
      };
    }

    const earnedZeroStop = summary.won && summary.redStops === 0;
    const isNewBest = !existing || timeSec < existing.bestTimeSec;
    const isNewWin = summary.won && !existing?.won;
    const isNewZeroStopMedal = earnedZeroStop && !existing?.zeroStopMedal;

    const updated: LevelCareerRecord = {
      bestTimeSec: existing ? Math.min(existing.bestTimeSec, timeSec) : timeSec,
      won: Boolean(existing?.won || summary.won),
      zeroStopMedal: Boolean(existing?.zeroStopMedal || earnedZeroStop)
    };

    this.records[summary.levelId] = updated;
    const storagePersisted = this.saveToStorage();

    return {
      saved: true,
      skippedDemo: false,
      storagePersisted,
      isNewBest,
      isNewWin,
      isNewZeroStopMedal,
      record: { ...updated }
    };
  }
}
