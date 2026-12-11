import { describe, expect, it } from 'vitest';
import {
  computeWallClockMinutes,
  countSentences,
  extractGroupTag,
  generateSessionSynthesis,
  type ArchivedSessionGroup,
} from './sessionSynthesis';
import { SEED_EXERCISE_BANK } from './seedData';

describe('sessionSynthesis service (concise WhatsApp synthesis <= 5 sentences)', () => {
  const sampleSession: ArchivedSessionGroup = {
    key: 'SESS-20261211-TEST01',
    sessionId: 'SESS-20261211-TEST01',
    date: '2026-12-11',
    totalMinutes: 75,
    participants: ['Julien M.', 'Thomas R.', 'Camille L.', 'Lucas V.'],
    rows: [
      {
        rowIndex: 7,
        date: '2026-12-11',
        order: 1,
        axis: 'AXE 1 : Régularité & Déplacements',
        exerciseName: 'Falkenberg classique (2 RV / 1 CD pivot)',
        durationMin: 15,
        details: 'Appuis dynamiques',
        participants: ['Julien M.', 'Thomas R.', 'Camille L.', 'Lucas V.'],
        sessionId: 'SESS-20261211-TEST01',
      },
      {
        rowIndex: 8,
        date: '2026-12-11',
        order: 2,
        axis: 'AXE 2 : Service & Remise',
        exerciseName: 'Service court coupé + remise poussette tendue',
        durationMin: 20,
        details: '[Groupe A (Confirmés)] Double rebond et 3e balle',
        participants: ['Julien M.', 'Thomas R.', 'Camille L.', 'Lucas V.'],
        sessionId: 'SESS-20261211-TEST01',
      },
      {
        rowIndex: 9,
        date: '2026-12-11',
        order: 2,
        axis: 'AXE 2 : Service & Remise',
        exerciseName: 'Service long rapide + bloc actif',
        durationMin: 20,
        details: '[Groupe B (Débutants)] Placement et replacement',
        participants: ['Julien M.', 'Thomas R.', 'Camille L.', 'Lucas V.'],
        sessionId: 'SESS-20261211-TEST01',
      },
      {
        rowIndex: 10,
        date: '2026-12-11',
        order: 3,
        axis: 'AXE 4 : Jeu contre & avec Picot / Anti',
        exerciseName: 'Alternance Topspin rotation / Poussette sur Picot long',
        durationMin: 20,
        details: 'Gestion inversion effet',
        participants: ['Julien M.', 'Thomas R.', 'Camille L.', 'Lucas V.'],
        sessionId: 'SESS-20261211-TEST01',
      },
      {
        rowIndex: 11,
        date: '2026-12-11',
        order: 4,
        axis: 'MATCHS & SITUATIONS DE JEU',
        exerciseName: 'Sets à thème : départ 6-6',
        durationMin: 20,
        details: 'Fins de sets sous pression',
        participants: ['Julien M.', 'Thomas R.', 'Camille L.', 'Lucas V.'],
        sessionId: 'SESS-20261211-TEST01',
      },
    ],
  };

  it('extracts group tags and deduplicates synchronized wall-clock duration for A/B slots', () => {
    expect(extractGroupTag('[Groupe A (Confirmés)] Double rebond')).toEqual({
      groupTag: 'Groupe A (Confirmés)',
      cleanDetails: 'Double rebond',
    });
    expect(computeWallClockMinutes(sampleSession.rows)).toBe(75);
  });

  it('produces a concise synthesis of strictly <= 5 sentences covering technical, physical, tactical aspects and match benefits without listing individual exercises', () => {
    const withoutNote = generateSessionSynthesis({
      session: sampleSession,
      exercisesBank: SEED_EXERCISE_BANK.exercises,
      format: 'whatsapp',
    });

    expect(withoutNote.wallClockMinutes).toBe(75);
    expect(withoutNote.hasMultiLevel).toBe(true);
    expect(withoutNote.axesCount).toBe(4);
    expect(withoutNote.sentenceCount).toBe(4);
    expect(countSentences(withoutNote.text)).toBeLessThanOrEqual(5);

    // Covers technical, physical, tactical, coherence & match benefits
    expect(withoutNote.text).toContain('technique et physique');
    expect(withoutNote.text).toContain('tactique');
    expect(withoutNote.text).toContain('améliore en match');
    expect(withoutNote.text).toContain('Groupes A/B');

    // Does NOT dump individual exercise titles or descriptions
    expect(withoutNote.text).not.toContain('Falkenberg classique');
    expect(withoutNote.text).not.toContain('Sets à thème : départ 6-6');

    // With a 1-sentence coach note, still <= 5 sentences
    const withNote = generateSessionSynthesis({
      session: sampleSession,
      exercisesBank: SEED_EXERCISE_BANK.exercises,
      format: 'whatsapp',
      coachNote: 'Bravo à tous, rendez-vous jeudi !',
    });
    expect(withNote.sentenceCount).toBe(5);
    expect(countSentences(withNote.text)).toBeLessThanOrEqual(5);
  });

  it('generates plain text format without markdown asterisks and <= 5 sentences', () => {
    const result = generateSessionSynthesis({
      session: sampleSession,
      exercisesBank: SEED_EXERCISE_BANK.exercises,
      format: 'plain',
    });

    expect(result.text).not.toContain('*');
    expect(result.sentenceCount).toBe(4);
    expect(result.text).toContain('Ce que cela améliore en match');
  });
});
