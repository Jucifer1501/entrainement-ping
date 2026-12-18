import { countSentences, type SynthesisFormat } from '@/services/sessionSynthesis';

export interface SynthesisExerciseDetail {
  order: number;
  axis: string;
  exerciseName: string;
  durationMin: number;
  details?: string;
  groupTag?: string | null;
  technicalFocus?: string;
  description?: string;
  picotCompatibility?: string;
  niveauCible?: string;
}

export interface GenerateSynthesisPayload {
  date: string;
  wallClockMinutes: number;
  participantsCount: number;
  format: SynthesisFormat;
  coachNote?: string;
  exercises: SynthesisExerciseDetail[];
  recentSavedSyntheses?: string[];
}

export interface GeminiSynthesisResponse {
  text: string;
  sentenceCount: number;
  model: string;
  usedExamplesCount: number;
}

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_TIMEOUT_MS = 20_000;

const COACH_VOICE_SYSTEM_INSTRUCTION = `Tu es l'entraîneur de tennis de table d'un club amateur qui rédige un court message de debrief juste après la séance, prêt à être envoyé sur le groupe WhatsApp des joueurs.

TON & STYLE DE L'ENTRAÎNEUR (À IMITER FIDÈLEMENT) :
- Tu parles directement aux joueurs en les vouvoyant collectivement (« vous ») et en utilisant « nous » ou « on » pour le travail fait ensemble, comme si tu leur parlais au bord de la table.
- Ton naturel, chaleureux, concret, direct et pédagogue — jamais robotique, jamais scolaire, jamais de formules creuses ou administratives.
- Tu relies toujours la technique et le physique (calage du contact de balle, appuis équilibrés, ne pas taper en déplacement, petits pas d'ajustement, lecture de balle, prise d'information) à l'utilité concrète en match (fermer le jeu, éviter de se faire agresser, prendre l'initiative dès l'ouverture, éliminer les fautes directes, gagner des points en match).
- Exemple réel de ton debrief habituel :
  « Petit debrief habituel d'hier. Après les désormais traditionnels exercices de mise en chauffe et de déplacements, nous avons commencé à travailler les services. Les services coupés courts permettent de fermer le jeu et éviter que l'adversaire vous agresse, tandis que le latéral sortant aide à obtenir un retour facile à attaquer. Enfin, le match à thème a mis l'accent sur l'importance de ne pas attendre la faute de l'adversaire et de prendre l'initiative dès l'ouverture. À bientôt ! »
- Autres tournures naturelles de ton style : « Bonjour à tous », « Petit debrief de la séance », « on a mis l'accent sur... », « ça vous aidera en match à... », « À bientôt ! ».

RÈGLES STRICTES DE RÉDACTION :
1. ANALYSE SPÉCIFIQUE À CETTE SÉANCE : appuie-toi uniquement sur les exercices réellement pratiqués ci-dessous (leurs axes, focus techniques, consignes et éventuels groupes A/B). Deux séances différentes doivent produire deux synthèses nettement différentes.
2. ZÉRO CATALOGUE D'EXERCICES : ne fais PAS de liste à puces et ne reprends PAS le détail ou le descriptif exercice par exercice. Fais une synthèse fluide et transversale des aspects techniques, physiques et tactiques travaillés, de leur cohérence, du « pourquoi » et de ce qu'ils améliorent en match.
3. LONGUEUR IMPÉRATIVE : 4 à 5 phrases MAXIMUM au total (ne JAMAIS dépasser 5 phrases, formule d'ouverture et de fin incluses).
4. PRÊT À COPIER-COLLER : renvoie UNIQUEMENT le message final, sans guillemets englobants, sans préambule (« Voici la synthèse : »), sans titre markdown (#) et sans liste à puces (- ou •).`;

function formatDateFrenchForPrompt(dateStr: string): string {
  const isoMatch = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!isoMatch) return dateStr;
  const [, y, m, d] = isoMatch;
  const parsed = new Date(
    Date.UTC(Number(y), Number(m) - 1, Number(d), 12, 0, 0)
  );
  if (Number.isNaN(parsed.getTime())) return dateStr;
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(parsed);
  } catch {
    return `${d}/${m}/${y}`;
  }
}

export function buildCoachSynthesisPrompt(payload: GenerateSynthesisPayload): {
  systemInstruction: string;
  userPrompt: string;
  usedExamplesCount: number;
} {
  const dateLabel = formatDateFrenchForPrompt(payload.date);
  const hasMultiLevel = payload.exercises.some((exo) => Boolean(exo.groupTag));

  const exerciseLines = payload.exercises.map((exo, idx) => {
    const parts: string[] = [
      `${idx + 1}. [${exo.axis || 'Axe général'}] ${exo.exerciseName} (${exo.durationMin} min)`,
    ];
    if (exo.groupTag) {
      parts.push(`Groupe : ${exo.groupTag}`);
    }
    if (exo.technicalFocus?.trim()) {
      parts.push(`Focus technique : ${exo.technicalFocus.trim()}`);
    }
    if (exo.details?.trim()) {
      parts.push(`Consignes séance : ${exo.details.trim()}`);
    }
    if (exo.description?.trim()) {
      const compactDesc = exo.description.trim().slice(0, 260);
      parts.push(`Contenu : ${compactDesc}`);
    }
    if (
      exo.picotCompatibility &&
      (exo.picotCompatibility === 'Spécifique Picot' ||
        exo.picotCompatibility === 'Adapté')
    ) {
      parts.push(`Picot/Anti : ${exo.picotCompatibility}`);
    }
    return parts.join(' | ');
  });

  const cleanExamples = (payload.recentSavedSyntheses ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length >= 40)
    .slice(0, 3);

  const sections: string[] = [
    `CONTEXTE DE LA SÉANCE À SYNTHÉTISER :`,
    `- Date : ${dateLabel} (${payload.date})`,
    `- Durée effective : ${payload.wallClockMinutes} minutes`,
    `- Participants : ${payload.participantsCount > 0 ? `${payload.participantsCount} joueurs présents` : 'non renseigné'}`,
    `- Différenciation par niveau (Groupes A/B) : ${hasMultiLevel ? 'Oui (évoque-le brièvement si pertinent)' : 'Non'}`,
    `- Format demandé : ${
      payload.format === 'whatsapp'
        ? 'WhatsApp club (style conversationnel fluide, 0 à 2 emojis discrets maximum, pas de surcharge markdown)'
        : 'Texte simple / e-mail (aucun emoji, aucun astérisque markdown)'
    }`,
  ];

  if (payload.coachNote?.trim()) {
    sections.push(
      `- Mot spécifique du coach à intégrer naturellement : « ${payload.coachNote.trim()} »`
    );
  }

  sections.push(
    '',
    `EXERCICES RÉELLEMENT PRATIQUÉS LORS DE CETTE SÉANCE :`,
    ...exerciseLines
  );

  if (cleanExamples.length > 0) {
    sections.push(
      '',
      `TES DERNIÈRES SYNTHÈSES SAUVEGARDÉES (inspire-toi de ce ton personnel et évite de répéter mot pour mot les mêmes phrases d'accroche) :`,
      ...cleanExamples.map(
        (ex, i) => `Exemple ${i + 1} : « ${ex.slice(0, 600)} »`
      )
    );
  }

  sections.push(
    '',
    `CONSIGNE FINALE : Rédige maintenant le message de debrief de CETTE séance en 4 à 5 phrases maximum, fluide, concret, fidèle aux exercices ci-dessus et directement prêt à être collé sur WhatsApp.`
  );

  return {
    systemInstruction: COACH_VOICE_SYSTEM_INSTRUCTION,
    userPrompt: sections.join('\n'),
    usedExamplesCount: cleanExamples.length,
  };
}

export function sanitizeGeminiSynthesisOutput(
  rawText: string,
  format: SynthesisFormat
): string {
  let text = rawText.trim();

  // Remove accidental code fences
  text = text.replace(/^```[\w-]*\s*/i, '').replace(/\s*```$/i, '').trim();

  // Remove accidental leading meta-preamble line first
  text = text
    .replace(
      /^(?:voici\s+(?:la\s+|une\s+|votre\s+)?synth[èe]se[^:\n]*:|synth[èe]se\s*:)\s*/i,
      ''
    )
    .trim();

  // Then strip accidental surrounding quotes
  if (
    (text.startsWith('«') && text.endsWith('»')) ||
    (text.startsWith('"') && text.endsWith('"'))
  ) {
    text = text.slice(1, -1).trim();
  }

  // Strip markdown headings or bullet prefixes if any slipped in
  text = text
    .split('\n')
    .map((line) => line.replace(/^\s*(?:#{1,4}\s+|[-•*]\s+)/, '').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (format === 'plain') {
    text = text.replace(/\*/g, '');
  }

  return text;
}

interface GeminiApiPart {
  text?: string;
}

interface GeminiApiResponse {
  candidates?: Array<{
    content?: {
      parts?: GeminiApiPart[];
    };
    finishReason?: string;
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

export async function generateSynthesisWithGemini(
  payload: GenerateSynthesisPayload,
  apiKey: string,
  model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL
): Promise<GeminiSynthesisResponse> {
  const { systemInstruction, userPrompt, usedExamplesCount } =
    buildCoachSynthesisPrompt(payload);

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const generationConfig: Record<string, unknown> = {
    temperature: 0.75,
    topP: 0.9,
    maxOutputTokens: 700,
  };

  // Disable thinking tokens on Gemini 2.5 models for fast, crisp WhatsApp messages
  if (model.includes('2.5')) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: systemInstruction }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: userPrompt }],
          },
        ],
        generationConfig,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });

    const data = (await response.json().catch(() => ({}))) as GeminiApiResponse;

    if (!response.ok) {
      const apiMsg = data.error?.message || `HTTP ${response.status}`;
      throw new Error(`Erreur API Gemini (${response.status}) : ${apiMsg}`);
    }

    const rawText = (data.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();

    if (!rawText) {
      throw new Error('Réponse vide renvoyée par Gemini.');
    }

    const cleanText = sanitizeGeminiSynthesisOutput(rawText, payload.format);
    return {
      text: cleanText,
      sentenceCount: countSentences(cleanText),
      model,
      usedExamplesCount,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Délai dépassé lors de la génération Gemini (20 s).');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}
