import type { Exercise } from '@/types';
import type { ArchivedSessionGroup } from '@/services/sessionSynthesis';
import {
  isGenericAxisLabel,
  isRealExercise,
} from '@/services/sheetsConnector';

export interface ExerciseUsageEntry {
  key: string;
  name: string;
  axis: string;
  /** Number of distinct archived sessions where this exercise was practiced */
  count: number;
  /** Total minutes logged across archived sessions */
  totalMinutes: number;
  /** Most recent session date (YYYY-MM-DD) or null if never performed */
  lastDate: string | null;
  /** True when the exercise comes from 'Banque Exo' */
  inBank: boolean;
}

export interface ExerciseUsageStats {
  /** Top N most performed exercises (strictly count > 0, excluding Axe 1 & Axe 2) */
  mostDone: ExerciseUsageEntry[];
  /** Bottom N least performed exercises from the pool (excluding Axe 1 & Axe 2) */
  leastDone: ExerciseUsageEntry[];
  /** Total eligible exercises in the pool (excluding Axe 1 & Axe 2) */
  totalEligible: number;
  /** Count of eligible exercises never performed yet (count === 0) */
  neverDoneCount: number;
  /** Max count among mostDone (for progress bar scaling) */
  maxCount: number;
}

function normalizeLabel(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Returns true if an axis (or its section header) belongs to Axe 1 or Axe 2.
 * Matches patterns like "AXE 1 : ...", "Axe 2", "AXE 01", "1 - ...", "2. ..."
 * without falsely matching "AXE 10" or "AXE 12".
 */
export function isAxis1Or2(axis: string, sectionTitle?: string): boolean {
  const candidates = [axis, sectionTitle ?? '']
    .map(normalizeLabel)
    .filter(Boolean);

  for (const text of candidates) {
    if (/\baxe\s*0?[12]\b/.test(text)) {
      return true;
    }
    if (/^\s*0?[12]\s*[-–—.):]/.test(text)) {
      return true;
    }
  }
  return false;
}

/**
 * Computes the top N most performed and N least performed exercises,
 * excluding Axe 1 and Axe 2, directly from archived sessions ('Séances')
 * combined with the full 'Banque Exo' catalog (so 0× exercises are surfaced).
 */
export function computeExerciseUsageStats(
  groupedSessions: readonly ArchivedSessionGroup[],
  exercisesBank: readonly Exercise[],
  limit = 5
): ExerciseUsageStats {
  const hasArchivedSessions = groupedSessions.length > 0;
  const entriesByKey = new Map<string, ExerciseUsageEntry>();

  // 1. Seed pool with all eligible exercises from 'Banque Exo' (hors Axe 1 & 2)
  for (const exo of exercisesBank) {
    if (!isRealExercise(exo)) continue;
    if (isAxis1Or2(exo.axis, exo.sectionTitle)) continue;
    const key = normalizeLabel(exo.name);
    if (!key) continue;
    if (!entriesByKey.has(key)) {
      entriesByKey.set(key, {
        key,
        name: exo.name.trim(),
        axis: exo.axis.trim() || exo.sectionTitle?.trim() || 'Autre',
        count: hasArchivedSessions ? 0 : Math.max(0, exo.nbRealises),
        totalMinutes: 0,
        lastDate: null,
        inBank: true,
      });
    }
  }

  // Also keep a quick lookup of bank exercises that belong to Axe 1 or Axe 2
  // so that even if a session row has a slightly different axis string, we still respect exclusion
  const excludedBankKeys = new Set<string>();
  for (const exo of exercisesBank) {
    if (isAxis1Or2(exo.axis, exo.sectionTitle)) {
      const key = normalizeLabel(exo.name);
      if (key) excludedBankKeys.add(key);
    }
  }

  // 2. Count distinct archived sessions per exercise from 'Séances'
  for (const session of groupedSessions) {
    const seenInSession = new Set<string>();

    for (const row of session.rows) {
      const key = normalizeLabel(row.exerciseName);
      if (!key) continue;
      if (isGenericAxisLabel(row.exerciseName)) continue;
      if (isAxis1Or2(row.axis) || excludedBankKeys.has(key)) continue;

      let entry = entriesByKey.get(key);
      if (!entry) {
        entry = {
          key,
          name: row.exerciseName.trim(),
          axis: row.axis.trim() || 'Autre',
          count: 0,
          totalMinutes: 0,
          lastDate: null,
          inBank: false,
        };
        entriesByKey.set(key, entry);
      }

      if (!seenInSession.has(key)) {
        seenInSession.add(key);
        entry.count += 1;
      }
      entry.totalMinutes += Math.max(0, row.durationMin);
      if (!entry.lastDate || session.date > entry.lastDate) {
        entry.lastDate = session.date;
      }
    }
  }

  const allEligible = Array.from(entriesByKey.values());
  const neverDoneCount = allEligible.filter((e) => e.count === 0).length;

  // 3. Top N most performed (strictly count > 0)
  const mostDone = allEligible
    .filter((e) => e.count > 0)
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.totalMinutes - a.totalMinutes ||
        (b.lastDate ?? '').localeCompare(a.lastDate ?? '') ||
        a.name.localeCompare(b.name, 'fr')
    )
    .slice(0, limit);

  // 4. Bottom N least performed (prefer bank catalog; spread across distinct axes on ties)
  const bankPool = allEligible.filter((e) => e.inBank);
  const leastCandidates = bankPool.length > 0 ? bankPool : allEligible;

  // Sort strictly by count ascending, then never-done / oldest lastDate first
  const sortedAsc = [...leastCandidates].sort((a, b) => {
    if (a.count !== b.count) return a.count - b.count;
    const aDate = a.lastDate ?? '';
    const bDate = b.lastDate ?? '';
    if (aDate !== bDate) return aDate.localeCompare(bDate);
    return a.name.localeCompare(b.name, 'fr');
  });

  // When breaking ties at the same count, pick round-robin across different axes for better coaching variety
  const leastDone: ExerciseUsageEntry[] = [];
  const usedKeys = new Set<string>();

  const distinctCounts = Array.from(new Set(sortedAsc.map((e) => e.count))).sort(
    (a, b) => a - b
  );

  for (const countLevel of distinctCounts) {
    if (leastDone.length >= limit) break;
    const atLevel = sortedAsc.filter(
      (e) => e.count === countLevel && !usedKeys.has(e.key)
    );
    const byAxis = new Map<string, ExerciseUsageEntry[]>();
    for (const item of atLevel) {
      const axisKey = normalizeLabel(item.axis);
      const bucket = byAxis.get(axisKey) ?? [];
      bucket.push(item);
      byAxis.set(axisKey, bucket);
    }

    const buckets = Array.from(byAxis.values());
    let progressed = true;
    while (leastDone.length < limit && progressed) {
      progressed = false;
      for (const bucket of buckets) {
        if (leastDone.length >= limit) break;
        const next = bucket.shift();
        if (next && !usedKeys.has(next.key)) {
          usedKeys.add(next.key);
          leastDone.push(next);
          progressed = true;
        }
      }
    }
  }

  const maxCount = Math.max(1, ...mostDone.map((e) => e.count));

  return {
    mostDone,
    leastDone,
    totalEligible: allEligible.length,
    neverDoneCount,
    maxCount,
  };
}
