import { describe, expect, it } from 'vitest';
import {
  computeWallClockMinutes,
  extractGroupTag,
  generateSessionSynthesis,
  type ArchivedSessionGroup,
} from './sessionSynthesis';
import { SEED_EXERCISE_BANK } from './seedData';

describe('sessionSynthesis service', () => {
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
    expect(
      extractGroupTag('[Groupe A (Confirmés)] Double rebond')
    ).toEqual({
      groupTag: 'Groupe A (Confirmés)',
      cleanDetails: 'Double rebond',
    });
    expect(extractGroupTag('Consigne simple')).toEqual({
      groupTag: null,
      cleanDetails: 'Consigne simple',
    });
    // 15 + 20 (shared slot order 2 for A & B) + 20 + 20 = 75 min (NOT 95 min)
    expect(computeWallClockMinutes(sampleSession.rows)).toBe(75);
  });

  it('generates a complete WhatsApp synthesis covering points worked, axis coherence, why worked, and match improvements', () => {
    const result = generateSessionSynthesis({
      session: sampleSession,
      exercisesBank: SEED_EXERCISE_BANK.exercises,
      format: 'whatsapp',
      coachNote: 'Bravo pour le sérieux, prochain entraînement vendredi !',
    });

    expect(result.wallClockMinutes).toBe(75);
    expect(result.hasMultiLevel).toBe(true);
    expect(result.axisInsights).toHaveLength(4);

    // Coherence covers complete progression + Picot + multi-level A/B
    expect(result.coherenceSummary).toContain('progression pédagogique complète');
    expect(result.coherenceSummary).toContain('Picot');
    expect(result.coherenceSummary).toContain('Groupe A / Groupe B');

    // Text includes all sections and details
    expect(result.text).toContain('SYNTHÈSE D’ENTRAÎNEMENT');
    expect(result.text).toContain('75 min');
    expect(result.text).toContain('Julien M., Thomas R., Camille L., Lucas V.');
    expect(result.text).toContain('COHÉRENCE DE LA SÉANCE');
    expect(result.text).toContain('POINTS TRAVAILLÉS');
    expect(result.text).toContain('[Groupe A (Confirmés)]');
    expect(result.text).toContain('[Groupe B (Débutants)]');
    expect(result.text).toContain('POURQUOI CES AXES & CE QU’ILS AMÉLIORENT');
    expect(result.text).toContain('Bénéfices en match');
    expect(result.text).toContain('MOT DU COACH');
    expect(result.text).toContain(
      'Bravo pour le sérieux, prochain entraînement vendredi !'
    );
  });

  it('generates plain text format without WhatsApp markdown asterisks', () => {
    const result = generateSessionSynthesis({
      session: sampleSession,
      exercisesBank: SEED_EXERCISE_BANK.exercises,
      format: 'plain',
    });

    expect(result.text).not.toContain('*');
    expect(result.text).toContain('1. COHÉRENCE DE LA SÉANCE');
    expect(result.text).toContain('2. POINTS TRAVAILLÉS');
    expect(result.text).toContain('3. POURQUOI CES AXES ET CE QU’ILS AMÉLIORENT');
  });
});
