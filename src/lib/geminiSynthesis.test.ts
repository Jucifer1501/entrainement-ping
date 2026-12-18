import { describe, expect, it } from 'vitest';
import {
  buildCoachSynthesisPrompt,
  sanitizeGeminiSynthesisOutput,
} from './geminiSynthesis';

describe('geminiSynthesis prompt builder & sanitizer', () => {
  it('builds a session-specific prompt enriched with exercise focuses and up to 3 saved coach examples', () => {
    const { systemInstruction, userPrompt, usedExamplesCount } =
      buildCoachSynthesisPrompt({
        date: '2026-12-18',
        wallClockMinutes: 90,
        participantsCount: 8,
        format: 'whatsapp',
        coachNote: 'Pensez à me dire vos envies pour jeudi',
        exercises: [
          {
            order: 1,
            axis: 'AXE 2 : Déplacements',
            exerciseName: 'Falkenberg',
            durationMin: 15,
            details: 'Petits pas et ancrage appuis',
            technicalFocus: 'Déplacements latéraux et pivot CD',
            description: 'Enchaînement RV, pivot CD puis CD extérieur.',
          },
          {
            order: 2,
            axis: 'AXE 5 : Services',
            exerciseName: 'Service marteau et latéral sortant',
            durationMin: 20,
            groupTag: 'Groupe A (Confirmés)',
            technicalFocus: 'Trajectoire fuyante pour ouvrir en CD',
          },
        ],
        recentSavedSyntheses: [
          'Petit debrief habituel d’hier. Nous avons travaillé les services coupés courts pour fermer le jeu. À bientôt !',
          'Bonjour à tous, belle séance axée sur les déplacements et la lecture de balle sous incertitude. À bientôt !',
          'Trop court', // filtered out (< 40 chars)
          'Troisième synthèse valide suffisamment longue pour inspirer le style personnel de l’entraîneur en club.',
          'Quatrième synthèse qui ne doit pas dépasser la limite de trois exemples.',
        ],
      });

    expect(systemInstruction).toContain('4 à 5 phrases MAXIMUM');
    expect(systemInstruction).toContain('Petit debrief habituel');
    expect(usedExamplesCount).toBe(3);

    expect(userPrompt).toContain('Falkenberg');
    expect(userPrompt).toContain('Déplacements latéraux et pivot CD');
    expect(userPrompt).toContain('Service marteau et latéral sortant');
    expect(userPrompt).toContain('Groupe A (Confirmés)');
    expect(userPrompt).toContain('Pensez à me dire vos envies pour jeudi');
    expect(userPrompt).toContain('Exemple 1');
    expect(userPrompt).toContain('Exemple 3');
    expect(userPrompt).not.toContain('Exemple 4');
    expect(userPrompt).not.toContain('Trop court');
  });

  it('sanitizes markdown fences, surrounding quotes, preambles, and bullet prefixes', () => {
    const raw =
      'Voici la synthèse :\n\n« - Petit debrief de la séance d’hier.\n- Nous avons bien travaillé les services courts pour fermer le jeu.\n*Bravo à tous* et à bientôt ! »';

    const waClean = sanitizeGeminiSynthesisOutput(raw, 'whatsapp');
    expect(waClean).not.toContain('Voici la synthèse');
    expect(waClean).not.toContain('«');
    expect(waClean).not.toMatch(/^\s*-\s/m);
    expect(waClean).toContain('*Bravo à tous*');

    const plainClean = sanitizeGeminiSynthesisOutput(raw, 'plain');
    expect(plainClean).not.toContain('*');
  });
});
