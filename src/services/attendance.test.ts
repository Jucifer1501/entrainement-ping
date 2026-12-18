import { describe, expect, it } from 'vitest';
import {
  computePlayerAttendance,
  groupArchivedSessions,
  parseParticipantList,
} from './attendance';
import { SEED_PLAYERS } from './seedData';
import type { SessionLogRow } from '@/types';

describe('attendance service', () => {
  it('parses participant lists with multiple separators and deduplicates case/accent-insensitively', () => {
    expect(
      parseParticipantList('Julien M., thomas r.; JULIEN M. / Camille L.\nSophie B.')
    ).toEqual(['Julien M.', 'thomas r.', 'Camille L.', 'Sophie B.']);
  });

  it('counts at most 1 participation per player per archived session regardless of exercise row count', () => {
    const rows: SessionLogRow[] = [
      // Session 1 has 3 exercise rows -> Julien M. & Thomas R. should each get 1 participation (NOT 3!)
      {
        rowIndex: 7,
        date: '2026-12-01',
        order: 1,
        axis: 'AXE 1',
        exerciseName: 'Exo A',
        durationMin: 15,
        details: '',
        participants: ['Julien M.', 'Thomas R.'],
        sessionId: 'SESS-1',
      },
      {
        rowIndex: 8,
        date: '2026-12-01',
        order: 2,
        axis: 'AXE 2',
        exerciseName: 'Exo B',
        durationMin: 20,
        details: '',
        participants: ['julien m.', 'Thomas  R.'],
        sessionId: 'SESS-1',
      },
      {
        rowIndex: 9,
        date: '2026-12-01',
        order: 3,
        axis: 'MATCHS',
        exerciseName: 'Exo C',
        durationMin: 20,
        details: '',
        participants: ['Julien M.', 'Thomas'], // unique first-name match -> still same Thomas R., no double count!
        sessionId: 'SESS-1',
      },
      // Session 2: Julien M. + Camille L. + Invité inconnu
      {
        rowIndex: 10,
        date: '2026-12-08',
        order: 1,
        axis: 'AXE 1',
        exerciseName: 'Exo A',
        durationMin: 20,
        details: '',
        participants: ['Julien M.', 'Camille L.', 'Invité Test'],
        sessionId: 'SESS-2',
      },
    ];

    const grouped = groupArchivedSessions(rows);
    expect(grouped).toHaveLength(2);
    // Session 1 has 2 unique participants (not 3 or 4)
    const sess1 = grouped.find((g) => g.sessionId === 'SESS-1');
    expect(sess1?.participants).toEqual(['Julien M.', 'Thomas R.', 'Thomas']);

    const audit = computePlayerAttendance(grouped, SEED_PLAYERS);
    expect(audit.totalSessions).toBe(2);
    expect(audit.avgParticipantsPerSession).toBe(2.5);
    expect(audit.countsByPlayerId.get('J-001')).toBe(2); // Julien M. -> 2 sessions
    expect(audit.countsByPlayerId.get('J-002')).toBe(1); // Thomas R. -> 1 session (deduplicated even with "Thomas" on row 3!)
    expect(audit.countsByPlayerId.get('J-003')).toBe(1); // Camille L. -> 1 session
    expect(audit.countsByPlayerId.get('J-004')).toBe(0); // Marc D. -> 0 sessions

    // Detects drift against stale Profils joueurs!H values (SEED_PLAYERS has 14, 12, 15...)
    expect(audit.driftedPlayers.length).toBeGreaterThan(0);

    // Tracks unmatched names cleanly
    expect(audit.unmatchedParticipants).toEqual([
      { name: 'Invité Test', count: 1 },
    ]);
  });
});
