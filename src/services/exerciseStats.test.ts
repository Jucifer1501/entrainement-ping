import { describe, expect, it } from 'vitest';
import {
  computeExerciseUsageStats,
  isAxis1Or2,
} from './exerciseStats';
import type { Exercise } from '@/types';
import type { ArchivedSessionGroup } from './sessionSynthesis';

function makeExo(
  id: string,
  axis: string,
  name: string,
  nbRealises = 0,
  sectionTitle?: string
): Exercise {
  return {
    rowIndex: 10,
    id,
    axis,
    sectionTitle,
    name,
    technicalFocus: '',
    description: '',
    basketSuitability: 'Possible',
    picotCompatibility: 'Adapté',
    nbRealises,
  };
}

describe('exerciseStats (Top 5 most/least performed excluding Axe 1 & 2)', () => {
  it('accurately detects Axe 1 and Axe 2 without excluding Axe 3+, Axe 10, or Axe 12', () => {
    expect(isAxis1Or2('AXE 1 : Préparation physique')).toBe(true);
    expect(isAxis1Or2('Axe 2 : Régularité fermée')).toBe(true);
    expect(isAxis1Or2('axe 01')).toBe(true);
    expect(isAxis1Or2('1- Préparation physique')).toBe(true);
    expect(isAxis1Or2('2. Régularité fermée')).toBe(true);
    expect(isAxis1Or2('Échauffement', 'AXE 1 : Mise en route')).toBe(true);

    expect(isAxis1Or2('AXE 3 : Déplacements')).toBe(false);
    expect(isAxis1Or2('AXE 4 : Incertitude')).toBe(false);
    expect(isAxis1Or2('AXE 5 : Services')).toBe(false);
    expect(isAxis1Or2('MATCHS & SITUATIONS DE JEU')).toBe(false);
    expect(isAxis1Or2('AXE 10 : Bonus')).toBe(false);
    expect(isAxis1Or2('AXE 12 : Autre')).toBe(false);
  });

  it('computes top 5 most performed and 5 least performed excluding Axe 1 & 2', () => {
    const bank: Exercise[] = [
      makeExo('EXO-001', 'AXE 1 : Préparation physique', 'Échauffement rapide'),
      makeExo('EXO-002', 'AXE 2 : Régularité fermée', 'Régul CD/CD'),
      makeExo('EXO-003', 'AXE 3 : Déplacements', 'Falkenberg'),
      makeExo('EXO-004', 'AXE 3 : Déplacements', 'Exercice en 8'),
      makeExo('EXO-005', 'AXE 4 : Incertitude', 'Suédois-japonais'),
      makeExo('EXO-006', 'AXE 4 : Incertitude', 'Aléatoire 2 zones'),
      makeExo('EXO-007', 'AXE 5 : Services', 'Service coupé court'),
      makeExo('EXO-008', 'AXE 5 : Services', 'Service marteau'),
      makeExo('EXO-009', 'AXE 6 : Matchs à thème', '3 poussettes obligatoires'),
      makeExo('EXO-010', 'AXE 6 : Matchs à thème', 'Départ 6-6'),
    ];

    const sessions: ArchivedSessionGroup[] = [
      {
        key: 'S1',
        sessionId: 'S1',
        date: '2026-12-01',
        totalMinutes: 60,
        participants: ['Julien'],
        rows: [
          {
            rowIndex: 7,
            date: '2026-12-01',
            order: 1,
            axis: 'AXE 1 : Préparation physique',
            exerciseName: 'Échauffement rapide',
            durationMin: 10,
            details: '',
            participants: ['Julien'],
            sessionId: 'S1',
          },
          {
            rowIndex: 8,
            date: '2026-12-01',
            order: 2,
            axis: 'AXE 2 : Régularité fermée',
            exerciseName: 'Régul CD/CD',
            durationMin: 10,
            details: '',
            participants: ['Julien'],
            sessionId: 'S1',
          },
          {
            rowIndex: 9,
            date: '2026-12-01',
            order: 3,
            axis: 'AXE 3 : Déplacements',
            exerciseName: 'Falkenberg',
            durationMin: 15,
            details: '',
            participants: ['Julien'],
            sessionId: 'S1',
          },
          {
            rowIndex: 10,
            date: '2026-12-01',
            order: 4,
            axis: 'AXE 5 : Services',
            exerciseName: 'Service coupé court',
            durationMin: 15,
            details: '',
            participants: ['Julien'],
            sessionId: 'S1',
          },
        ],
      },
      {
        key: 'S2',
        sessionId: 'S2',
        date: '2026-12-08',
        totalMinutes: 60,
        participants: ['Julien'],
        rows: [
          {
            rowIndex: 11,
            date: '2026-12-08',
            order: 1,
            axis: 'AXE 3 : Déplacements',
            exerciseName: 'Falkenberg',
            durationMin: 20,
            details: '',
            participants: ['Julien'],
            sessionId: 'S2',
          },
          {
            rowIndex: 12,
            date: '2026-12-08',
            order: 2,
            axis: 'AXE 4 : Incertitude',
            exerciseName: 'Suédois-japonais',
            durationMin: 15,
            details: '',
            participants: ['Julien'],
            sessionId: 'S2',
          },
        ],
      },
    ];

    const stats = computeExerciseUsageStats(sessions, bank, 5);

    // 8 eligible exercises (10 total - 2 in Axe 1 & 2)
    expect(stats.totalEligible).toBe(8);
    expect(stats.neverDoneCount).toBe(5);

    // Most done excludes Axe 1 & 2 and only includes count > 0 (ties broken by minutes then most recent date)
    expect(stats.mostDone.map((e) => [e.name, e.count])).toEqual([
      ['Falkenberg', 2],
      ['Suédois-japonais', 1],
      ['Service coupé court', 1],
    ]);

    // Least done surfaces the 5 exercises at 0× across Axes 3, 4, 5, 6
    expect(stats.leastDone).toHaveLength(5);
    expect(stats.leastDone.every((e) => e.count === 0)).toBe(true);
    expect(
      stats.leastDone.some(
        (e) =>
          e.name === 'Échauffement rapide' || e.name === 'Régul CD/CD'
      )
    ).toBe(false);
  });
});
