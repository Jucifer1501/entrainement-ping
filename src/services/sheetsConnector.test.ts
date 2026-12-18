import { describe, expect, it } from 'vitest';
import {
  buildPlayersAfterDeleteMatrix,
  buildUpdatedSessionsMatrix,
  computeExerciseRowDeltas,
  computeNextCode,
  computeParticipantDeltas,
  findExerciseRowForDelete,
  findFirstFreeRow,
  isGenericAxisLabel,
  normalizeGroupeCible,
  normalizeNiveauCible,
  normalizeSheetDate,
  parseExerciseBankRows,
  parsePlayersRows,
  parsePreparationRows,
  parseSessionRows,
  parseSynthesisRows,
} from './sheetsConnector';
import { SEED_EXERCISE_BANK, SEED_PLAYERS } from './seedData';

describe('sheetsConnector parsers & range helpers', () => {
  it('parses Banque Exo with interleaved Axis headers and trailing Picot Memo block without mixing them', () => {
    // Simulated A6:H15 rows
    const rawRows: string[][] = [
      ['AXE 1 : Régularité'], // row 6
      ['EXO-001', 'AXE 1 : Régularité', 'Falkenberg', 'Appuis', 'Consigne 1', 'Oui', 'Adapté', '3'], // row 7
      ['EXO-002', 'AXE 1 : Régularité', 'Diagonale', 'Contrôle', 'Consigne 2', 'Possible', 'Adapté', '1'], // row 8
      ['MATCHS & SITUATIONS DE JEU'], // row 9
      ['EXO-003', 'MATCHS & SITUATIONS DE JEU', 'Départ 6-6', 'Tactique', 'Consigne 3', 'Non adapté', 'Adapté', '5'], // row 10
      [], // row 11
      ['💡 MÉMO TECHNIQUE & CONSEILS PICOT'], // row 12
      ['Inversion', 'Un topspin saucé revient coupé.'], // row 13
      ['Service mou', 'Priver le picot d’effet.'], // row 14
    ];

    const bank = parseExerciseBankRows(rawRows);

    expect(bank.exercises).toHaveLength(3);
    expect(bank.exercises[0]?.rowIndex).toBe(7);
    expect(bank.exercises[2]?.rowIndex).toBe(10);
    expect(bank.axisLastRow['AXE 1 : Régularité']).toBe(8);
    expect(bank.axisLastRow['MATCHS & SITUATIONS DE JEU']).toBe(10);
    expect(bank.memoStartRow).toBe(12);
    expect(bank.picotMemos).toHaveLength(2);
    expect(bank.picotMemos[0]?.title).toBe('Inversion');
    expect(bank.picotMemos[1]?.content).toBe('Priver le picot d’effet.');
  });

  it('parses Profils joueurs from B4:I100 with accurate 1-based rowIndex', () => {
    const rawRows: string[][] = [
      ['J-001', 'Julien', '1450', 'BS', 'Picot long', 'Crabe', '12', 'Oui'],
      ['J-002', 'Sophie', '1020', 'BS', 'Anti-top', 'Défense', '7', 'Non'],
    ];
    const players = parsePlayersRows(rawRows);
    expect(players).toHaveLength(2);
    expect(players[0]?.rowIndex).toBe(4);
    expect(players[0]?.backhandRubber).toBe('Picot long');
    expect(players[1]?.rowIndex).toBe(5);
    expect(players[1]?.active).toBe('Non');
  });

  it('computes first free row safely for Séances!B7:I500 and increments IDs', () => {
    expect(findFirstFreeRow([], 7)).toBe(7);
    expect(findFirstFreeRow([['2026-11-10', '1'], ['2026-11-10', '2']], 7)).toBe(9);
    expect(computeNextCode(['J-001', 'J-009', 'J-003'], 'J')).toBe('J-010');
    expect(computeNextCode(['EXO-012', 'EXO-004'], 'EXO')).toBe('EXO-013');
  });

  it('parses Séances rows including comma-separated participants and ID_Session', () => {
    const rows = parseSessionRows([
      [
        '2026-11-20',
        '1',
        'AXE 1',
        'Falkenberg',
        '20',
        'Bon rythme',
        'Julien, Thomas, Camille',
        'SESS-20261120-ABCD',
      ],
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.rowIndex).toBe(7);
    expect(rows[0]?.participants).toEqual(['Julien', 'Thomas', 'Camille']);
    expect(rows[0]?.sessionId).toBe('SESS-20261120-ABCD');
  });

  it('handles emoji-prefixed axis headers, French dates, Excel serial dates, and spaced FFTT points', () => {
    const bank = parseExerciseBankRows([
      ['🎯 AXE 1 : RÉGULARITÉ'],
      ['EXO-001', 'AXE 1 : RÉGULARITÉ', 'Gamme CD', 'Placement', 'Consignes', 'Oui', 'Adapté', '2'],
      ['🏓 MATCHS & SITUATIONS DE JEU'],
      ['EXO-002', 'MATCHS & SITUATIONS DE JEU', 'Set 6-6', 'Tactique', 'Consignes', 'Non adapté', 'Adapté', '4'],
    ]);
    expect(bank.exercises).toHaveLength(2);
    expect(bank.axisLastRow['🎯 AXE 1 : RÉGULARITÉ']).toBe(7);
    expect(bank.axisLastRow['🏓 MATCHS & SITUATIONS DE JEU']).toBe(9);

    const players = parsePlayersRows([
      ['J-001', 'Marc', '1 420 pts', 'BS', 'Picot long', 'Défense', '10', 'Oui'],
    ]);
    expect(players[0]?.pointsFftt).toBe(1420);

    expect(normalizeSheetDate('20/11/2026')).toBe('2026-11-20');
    expect(normalizeSheetDate('2026-11-20')).toBe('2026-11-20');
    expect(normalizeSheetDate(46346)).toBe('2026-11-20');

    // Pre-filled formula/default columns (e.g. col H = 0, col I = "Oui") should not block findFirstFreeRow
    const rowsWithPreFilledFormulas: unknown[][] = [
      ['J-001', 'Marc', 1400, 'BS', 'BS', '', 5, 'Oui'],
      ['', '', '', '', '', '', 0, 'Oui'],
      ['', '', '', '', '', '', 0, 'Oui'],
    ];
    expect(findFirstFreeRow(rowsWithPreFilledFormulas, 4, [0, 1])).toBe(5);
  });

  it('parses niveauCible from Banque Exo col I and groupeCible from Préparation col I with safe defaults', () => {
    const bank = parseExerciseBankRows([
      ['AXE 2 : Service & Remise'],
      ['EXO-010', 'AXE 2 : Service & Remise', 'Service court', 'Effet', 'Desc', 'Non adapté', 'Adapté', '2', 'Confirmé'],
      ['EXO-011', 'AXE 2 : Service & Remise', 'Service simple', 'Placement', 'Desc', 'Oui', 'Adapté', '1'], // empty col I -> Tous niveaux
    ]);
    expect(bank.exercises[0]?.niveauCible).toBe('Confirmé');
    expect(bank.exercises[1]?.niveauCible).toBe('Tous niveaux');
    expect(normalizeNiveauCible('Débutant')).toBe('Débutant');
    expect(normalizeNiveauCible('')).toBe('Tous niveaux');

    const prep = parsePreparationRows([
      ['26/11/2026', 1, 'AXE 1', 'Échauffement', 15, 'Gammes', 'EXO-001'], // empty col I -> Tous
      ['26/11/2026', 2, 'AXE 2', 'Service court', 20, 'Effet', 'EXO-010', 'Groupe A (Confirmés)'],
      ['26/11/2026', 2, 'AXE 2', 'Service simple', 20, 'Placement', 'EXO-011', 'Groupe B (Débutants)'],
    ]);
    expect(prep).toHaveLength(3);
    expect(prep[0]?.groupeCible).toBe('Tous');
    expect(prep[1]?.groupeCible).toBe('Groupe A (Confirmés)');
    expect(prep[1]?.order).toBe(2);
    expect(prep[2]?.groupeCible).toBe('Groupe B (Débutants)');
    expect(prep[2]?.order).toBe(2);
    expect(normalizeGroupeCible('Groupe B')).toBe('Groupe B (Débutants)');
  });

  it('parses saved syntheses from Synthèses!A2:D500 with rowIndex', () => {
    const map = parseSynthesisRows([
      ['SESS-20261211-01', '11/12/2026', 'Synthèse courte prête pour WhatsApp.', '2026-12-11T12:00:00Z'],
      [],
      ['DATE-2026-12-04', '2026-12-04', 'Deuxième synthèse sauvegardée.', '2026-12-04T21:30:00Z'],
    ]);
    expect(Object.keys(map)).toEqual(['SESS-20261211-01', 'DATE-2026-12-04']);
    expect(map['SESS-20261211-01']?.rowIndex).toBe(2);
    expect(map['SESS-20261211-01']?.date).toBe('2026-12-11');
    expect(map['DATE-2026-12-04']?.rowIndex).toBe(4);
  });

  it('rebuilds Séances B7:I matrix cleanly when an archived session shrinks or grows and computes exact counter deltas', () => {
    const existing = [
      {
        rowIndex: 7,
        date: '2026-12-01',
        order: 1,
        axis: 'AXE 1 : Régularité & Déplacements',
        exerciseName: 'Falkenberg classique (2 RV / 1 CD pivot)',
        durationMin: 15,
        details: 'R1',
        participants: ['Julien M.', 'Thomas R.'],
        sessionId: 'SESS-1',
      },
      {
        rowIndex: 8,
        date: '2026-12-01',
        order: 2,
        axis: 'AXE 2 : Service & Remise',
        exerciseName: 'Service court coupé + remise poussette tendue',
        durationMin: 20,
        details: 'R2',
        participants: ['Julien M.', 'Thomas R.'],
        sessionId: 'SESS-1',
      },
      {
        rowIndex: 9,
        date: '2026-12-08',
        order: 1,
        axis: 'MATCHS & SITUATIONS DE JEU',
        exerciseName: 'Sets à thème : départ 6-6',
        durationMin: 20,
        details: 'R3',
        participants: ['Camille L.'],
        sessionId: 'SESS-2',
      },
    ];

    // Shrink SESS-1 from 2 exercises to 1 different exercise -> pads 1 empty row strictly in B:I
    const { matrix, endRow1Based } = buildUpdatedSessionsMatrix(
      existing,
      'SESS-1',
      [
        [
          '2026-12-01',
          1,
          'AXE 1 : Régularité & Déplacements',
          'Diagonale CD puis changement ligne',
          20,
          'Corrigé',
          'Julien M., Camille L.',
          'SESS-1',
        ],
      ]
    );

    expect(endRow1Based).toBe(9);
    expect(matrix).toHaveLength(3);
    expect(matrix[0]?.[3]).toBe('Diagonale CD puis changement ligne');
    expect(matrix[1]?.[7]).toBe('SESS-2'); // SESS-2 preserved intact
    expect(matrix[2]).toEqual(['', '', '', '', '', '', '', '']); // freed row cleared in B:I only

    // Exercise counter deltas: Falkenberg (-1), Service court (-1), Diagonale (+1)
    const exoDeltas = computeExerciseRowDeltas(
      existing.slice(0, 2),
      [
        {
          exerciseId: 'EXO-002',
          exerciseRowIndex: 8,
          exerciseName: 'Diagonale CD puis changement ligne',
        },
      ],
      SEED_EXERCISE_BANK.exercises
    );
    expect(exoDeltas.get(7)).toBe(-1); // EXO-001 removed
    expect(exoDeltas.get(10)).toBe(-1); // EXO-003 removed
    expect(exoDeltas.get(8)).toBe(1); // EXO-002 added

    // Participant deltas: Thomas R. (-1), Camille L. (+1), Julien M. unchanged
    const playerDeltas = computeParticipantDeltas(
      ['Julien M.', 'Thomas R.'],
      ['Julien M.', 'Camille L.'],
      SEED_PLAYERS
    );
    expect(playerDeltas.get(4)).toBeUndefined(); // Julien M. unchanged
    expect(playerDeltas.get(5)).toBe(-1); // Thomas R. removed
    expect(playerDeltas.get(6)).toBe(1); // Camille L. added

    // Deleting an entire session (replacementRows = []) compacts remaining rows & clears freed trailing rows in B:I
    const deleted = buildUpdatedSessionsMatrix(existing, 'SESS-1', []);
    expect(deleted.endRow1Based).toBe(9);
    expect(deleted.matrix[0]?.[7]).toBe('SESS-2');
    expect(deleted.matrix[1]).toEqual(['', '', '', '', '', '', '', '']);
    expect(deleted.matrix[2]).toEqual(['', '', '', '', '', '', '', '']);

    // Deletion decrements all exercises and participants from the deleted session
    const deleteExoDeltas = computeExerciseRowDeltas(
      existing.slice(0, 2),
      [],
      SEED_EXERCISE_BANK.exercises
    );
    expect(deleteExoDeltas.get(7)).toBe(-1);
    expect(deleteExoDeltas.get(10)).toBe(-1);

    const deletePlayerDeltas = computeParticipantDeltas(
      ['Julien M.', 'Thomas R.'],
      [],
      SEED_PLAYERS
    );
    expect(deletePlayerDeltas.get(4)).toBe(-1);
    expect(deletePlayerDeltas.get(5)).toBe(-1);
  });

  it('compacts Profils joueurs B4:I matrix safely when deleting a player and clears the vacated row', () => {
    const sample = SEED_PLAYERS.slice(0, 3); // rows 4, 5, 6
    const result = buildPlayersAfterDeleteMatrix(sample, sample[1]!.id, 5);

    expect(result.removed).toBe(true);
    expect(result.endRow1Based).toBe(6);
    expect(result.remaining).toHaveLength(2);
    expect(result.remaining[0]?.id).toBe(sample[0]!.id);
    expect(result.remaining[0]?.rowIndex).toBe(4);
    expect(result.remaining[1]?.id).toBe(sample[2]!.id);
    expect(result.remaining[1]?.rowIndex).toBe(5);
    expect(result.matrix).toHaveLength(3);
    expect(result.matrix[2]).toEqual(['', '', '', '', '', '', '', '']);
  });

  it('excludes generic axis headings (AXE 1, AX 2, col B/C banners, emoji headings) from Banque Exo exercises', () => {
    expect(isGenericAxisLabel('AXE 1')).toBe(true);
    expect(isGenericAxisLabel('AX 2 : Régularité fermée')).toBe(true);
    expect(isGenericAxisLabel('🔥 AXE 3 - Déplacements')).toBe(true);
    expect(isGenericAxisLabel('MATCHS & SITUATIONS DE JEU')).toBe(true);
    expect(isGenericAxisLabel('Falkenberg classique')).toBe(false);
    expect(isGenericAxisLabel('Topspin sur balle coupée')).toBe(false);

    const parsed = parseExerciseBankRows([
      ['AXE 1 : Préparation physique'],
      ['', 'AX 2 : Régularité fermée', ''],
      ['', '', 'AXE 3 : Déplacements'],
      ['EXO-001', 'AXE 3 : Déplacements', 'AXE 3 : Déplacements', '', ''],
      [
        'EXO-002',
        'AXE 3 : Déplacements',
        'Falkenberg',
        'Appuis',
        'RV + pivot CD + CD extérieur',
        'Oui',
        'Adapté',
        '4',
      ],
      ['', 'AXE 4 : Services', 'AX 4', '', ''],
      [
        'EXO-003',
        'AXE 4 : Services',
        'Service coupé court',
        'Double rebond',
        'Fermer le jeu',
        'Possible',
        'Adapté',
        '2',
      ],
    ]);

    expect(parsed.exercises.map((e) => e.name)).toEqual([
      'Falkenberg',
      'Service coupé court',
    ]);
  });

  it('safely locates the live exercise row for deletion and refuses rows inside headers or the Picot memo block', () => {
    const parsed = parseExerciseBankRows([
      ['AXE 1 : Régularité'], // row 6
      ['EXO-001', 'AXE 1 : Régularité', 'Falkenberg', 'Appuis', 'Consigne', 'Oui', 'Adapté', '3'], // row 7
      ['EXO-002', 'AXE 1 : Régularité', 'Diagonale', 'Contrôle', 'Consigne', 'Possible', 'Adapté', '1'], // row 8
      ['💡 MÉMO TECHNIQUE & CONSEILS PICOT'], // row 9
      ['Inversion', 'Effet inversé'], // row 10
    ]);

    expect(
      findExerciseRowForDelete(parsed, {
        id: 'EXO-002',
        name: 'Diagonale',
        rowIndex: 8,
      })
    ).toBe(8);

    // Works even if rowIndex shifted locally
    expect(
      findExerciseRowForDelete(parsed, {
        id: 'EXO-002',
        name: 'Diagonale',
        rowIndex: 12,
      })
    ).toBe(8);

    // Refuses non-existent or memo rows
    expect(
      findExerciseRowForDelete(parsed, {
        id: 'EXO-999',
        name: 'Inversion',
        rowIndex: 10,
      })
    ).toBeNull();
  });
});
