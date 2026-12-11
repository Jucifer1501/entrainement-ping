import type { Exercise, SessionLogRow } from '@/types';

export type SynthesisFormat = 'whatsapp' | 'plain';

export interface ArchivedSessionGroup {
  key: string;
  sessionId: string;
  date: string;
  totalMinutes: number;
  participants: string[];
  rows: SessionLogRow[];
}

export interface SessionSynthesisInput {
  session: ArchivedSessionGroup;
  exercisesBank?: readonly Exercise[];
  format?: SynthesisFormat;
  coachNote?: string;
}

type AxisCategory =
  | 'regularite'
  | 'service_remise'
  | 'demarrage'
  | 'picot'
  | 'tactique'
  | 'matchs'
  | 'autre';

interface AxisInsight {
  axis: string;
  category: AxisCategory;
  minutes: number;
  sharePct: number;
  whyWorked: string;
  whatItImproves: string;
  exercises: Array<{
    name: string;
    durationMin: number;
    groupTag: string | null;
    technicalFocus: string;
    cleanDetails: string;
  }>;
}

export interface SessionSynthesisResult {
  text: string;
  coherenceSummary: string;
  axisInsights: AxisInsight[];
  hasMultiLevel: boolean;
  wallClockMinutes: number;
}

function classifyAxis(axis: string): AxisCategory {
  const lower = axis.toLowerCase();
  if (
    lower.includes('match') ||
    lower.includes('situation') ||
    lower.includes('jeu libre') ||
    lower.includes('compétition') ||
    lower.includes('set')
  ) {
    return 'matchs';
  }
  if (
    lower.includes('picot') ||
    lower.includes('anti') ||
    lower.includes('spécia') ||
    lower.includes('effet')
  ) {
    return 'picot';
  }
  if (lower.includes('service') || lower.includes('remise')) {
    return 'service_remise';
  }
  if (
    lower.includes('démarrage') ||
    lower.includes('demarrage') ||
    lower.includes('topspin') ||
    lower.includes('enchaîn') ||
    lower.includes('enchain') ||
    lower.includes('initiative') ||
    lower.includes('attaque')
  ) {
    return 'demarrage';
  }
  if (
    lower.includes('axe 1') ||
    lower.includes('régularité') ||
    lower.includes('regularite') ||
    lower.includes('déplacement') ||
    lower.includes('deplacement') ||
    lower.includes('échauffement') ||
    lower.includes('echauffement') ||
    lower.includes('placement') ||
    lower.includes('gamme')
  ) {
    return 'regularite';
  }
  if (
    lower.includes('tactique') ||
    lower.includes('schéma') ||
    lower.includes('schema') ||
    lower.includes('défense') ||
    lower.includes('defense') ||
    lower.includes('bloc') ||
    lower.includes('contre')
  ) {
    return 'tactique';
  }
  return 'autre';
}

const CATEGORY_PEDAGOGY: Record<
  AxisCategory,
  { why: string; improves: string }
> = {
  regularite: {
    why: 'Installer le rythme, la qualité d’appuis et la régularité de frappe pour sécuriser les échanges avant d’augmenter l’intensité.',
    improves:
      'La constance en échange, la vitesse de replacement, le transfert du poids du corps et la réduction des fautes directes.',
  },
  service_remise: {
    why: 'Prendre l’avantage dès les 2 premières balles du point, là où se décident une grande partie des échanges en compétition.',
    improves:
      'La lecture des effets adverses, la précision des remises (courtes ou agressives) et la capacité à empêcher l’adversaire de démarrer en premier.',
  },
  demarrage: {
    why: 'Travailler la prise d’initiative sur balle coupée ou flottante et l’enchaînement immédiat derrière le premier démarrage.',
    improves:
      'La sécurité de la 1re balle offensive, l’accélération sur la 2e balle (top frappé / pivot) et la continuité dans l’échange.',
  },
  picot: {
    why: 'Apprivoiser l’inversion d’effet, les variations de rythme et les placements clés face (ou avec) les revêtements Picot long / Anti-top.',
    improves:
      'La lucidité tactique face aux jeux atypiques, l’alternance rotation/poussette/frappe et la sérénité dans les matchs pièges.',
  },
  tactique: {
    why: 'Construire des schémas de jeu reproductibles et adapter ses choix de zones en fonction des réactions adverses.',
    improves:
      'La lecture tactique, le jeu au coude / dans les angles et la solidité en bloc ou en contre-initiative.',
  },
  matchs: {
    why: 'Transférer immédiatement les thèmes techniques travaillés dans des conditions de pression et de score proches de la compétition.',
    improves:
      'La gestion émotionnelle des points importants (fins de sets), la prise de décision rapide et la mise en application en match réel.',
  },
  autre: {
    why: 'Renforcer un secteur spécifique ciblé pour la progression collective du groupe.',
    improves:
      'La polyvalence technique, la maîtrise des intentions de jeu et la confiance à la table.',
  },
};

export function extractGroupTag(details: string): {
  groupTag: string | null;
  cleanDetails: string;
} {
  const trimmed = details.trim();
  const match = trimmed.match(
    /^\[(Groupe A \(Confirmés\)|Groupe B \(Débutants\))\]\s*(.*)$/i
  );
  if (!match) {
    return { groupTag: null, cleanDetails: trimmed };
  }
  return {
    groupTag: match[1] ?? null,
    cleanDetails: (match[2] ?? '').trim(),
  };
}

export function computeWallClockMinutes(rows: readonly SessionLogRow[]): number {
  if (rows.length === 0) return 0;
  // Deduplicate shared slot orders when Groupe A and Groupe B share the same synchronized slot
  const byOrder = new Map<number, number>();
  rows.forEach((row, idx) => {
    const { groupTag } = extractGroupTag(row.details);
    const key = groupTag ? row.order : 10_000 + idx;
    const prev = byOrder.get(key) ?? 0;
    if (row.durationMin > prev) {
      byOrder.set(key, row.durationMin);
    }
  });
  return Array.from(byOrder.values()).reduce((sum, m) => sum + m, 0);
}

function formatFrenchDate(dateStr: string): string {
  const isoMatch = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!isoMatch) return dateStr;
  const [, y, m, d] = isoMatch;
  const parsed = new Date(
    Date.UTC(Number(y), Number(m) - 1, Number(d), 12, 0, 0)
  );
  if (Number.isNaN(parsed.getTime())) return dateStr;
  try {
    const formatted = new Intl.DateTimeFormat('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(parsed);
    return formatted.charAt(0).toUpperCase() + formatted.slice(1);
  } catch {
    return dateStr;
  }
}

function buildCoherenceParagraph(
  categories: readonly AxisCategory[],
  hasMultiLevel: boolean
): string {
  const set = new Set(categories);
  const parts: string[] = [];

  if (set.has('regularite') && set.has('matchs') && set.size >= 3) {
    parts.push(
      'La séance suit une progression pédagogique complète : mise en route sur la régularité et les appuis, travail technique ciblé au cœur de la séance, puis transfert immédiat en situations de match.'
    );
  } else if (set.has('service_remise') && set.has('demarrage')) {
    parts.push(
      'Les axes s’enchaînent de manière très logique autour des 3 premières balles : créer une situation favorable dès le service ou la remise, puis concrétiser immédiatement par un premier démarrage et son enchaînement.'
    );
  } else if (set.has('regularite') && set.has('demarrage')) {
    parts.push(
      'La cohérence repose sur le lien entre stabilité des appuis et qualité offensive : poser des repères de régularité et de déplacement pour attaquer avec davantage de contrôle.'
    );
  } else if (set.has('matchs') && set.size >= 2) {
    parts.push(
      'Le fil conducteur associe le travail technique ciblé à une mise en application directe en match, afin d’ancrer les automatismes sous pression.'
    );
  } else if (set.size === 1) {
    parts.push(
      'Séance thématique focalisée sur un axe prioritaire afin d’accumuler un fort volume de répétitions et d’installer des repères durables.'
    );
  } else {
    parts.push(
      'Les axes sélectionnés se complètent pour équilibrer la maîtrise technique, l’adaptation tactique et la variété des situations rencontrées à la table.'
    );
  }

  if (set.has('picot')) {
    parts.push(
      'L’intégration du volet Picot / Anti-top apporte une vraie plus-value tactique en confrontant chacun aux variations et inversions d’effets.'
    );
  }

  if (hasMultiLevel) {
    parts.push(
      'La différenciation Groupe A / Groupe B sur un chrono synchronisé a permis à chaque table de travailler au bon niveau d’exigence tout en gardant une dynamique collective.'
    );
  }

  return parts.join(' ');
}

/**
 * Generates a structured, copy-paste-ready French coaching synthesis of an archived session:
 * - Points worked & exercises breakdown
 * - Pedagogical coherence across training axes
 * - Why each axis was worked & what it concretely improves in match play
 */
export function generateSessionSynthesis(
  input: SessionSynthesisInput
): SessionSynthesisResult {
  const {
    session,
    exercisesBank = [],
    format = 'whatsapp',
    coachNote = '',
  } = input;

  const bankByName = new Map<string, Exercise>();
  for (const exo of exercisesBank) {
    bankByName.set(exo.name.trim().toLowerCase(), exo);
  }

  const wallClockMinutes = computeWallClockMinutes(session.rows);
  const rawTotalMinutes = Math.max(
    1,
    session.rows.reduce((sum, r) => sum + r.durationMin, 0)
  );

  let hasMultiLevel = false;

  // Group rows by Axis preserving first-seen chronological order
  const axisMap = new Map<
    string,
    {
      axis: string;
      category: AxisCategory;
      minutes: number;
      exercises: AxisInsight['exercises'];
    }
  >();

  for (const row of session.rows) {
    const axis = row.axis.trim() || 'Thème général';
    const { groupTag, cleanDetails } = extractGroupTag(row.details);
    if (groupTag) hasMultiLevel = true;

    const matchedBank = bankByName.get(row.exerciseName.trim().toLowerCase());
    const technicalFocus = matchedBank?.technicalFocus?.trim() ?? '';

    const existing = axisMap.get(axis);
    const exerciseEntry = {
      name: row.exerciseName,
      durationMin: row.durationMin,
      groupTag,
      technicalFocus,
      cleanDetails,
    };

    if (!existing) {
      axisMap.set(axis, {
        axis,
        category: classifyAxis(axis),
        minutes: row.durationMin,
        exercises: [exerciseEntry],
      });
    } else {
      existing.minutes += row.durationMin;
      existing.exercises.push(exerciseEntry);
    }
  }

  const axisInsights: AxisInsight[] = Array.from(axisMap.values()).map(
    (entry) => {
      const pedagogy = CATEGORY_PEDAGOGY[entry.category];
      const uniqueFocuses = Array.from(
        new Set(entry.exercises.map((e) => e.technicalFocus).filter(Boolean))
      );

      const whyWorked =
        uniqueFocuses.length > 0
          ? `${pedagogy.why} Focus de la séance : ${uniqueFocuses.join(' ; ')}.`
          : pedagogy.why;

      return {
        axis: entry.axis,
        category: entry.category,
        minutes: entry.minutes,
        sharePct: Math.round((entry.minutes / rawTotalMinutes) * 100),
        whyWorked,
        whatItImproves: pedagogy.improves,
        exercises: entry.exercises,
      };
    }
  );

  const coherenceSummary = buildCoherenceParagraph(
    axisInsights.map((a) => a.category),
    hasMultiLevel
  );

  const formattedDate = formatFrenchDate(session.date);
  const bold = (s: string) => (format === 'whatsapp' ? `*${s}*` : s.toUpperCase());
  const isWa = format === 'whatsapp';

  const lines: string[] = [];

  // Header
  lines.push(
    isWa
      ? `🏓 *SYNTHÈSE D’ENTRAÎNEMENT — ${formattedDate}*`
      : `SYNTHÈSE D’ENTRAÎNEMENT — ${formattedDate}`
  );
  lines.push(
    isWa
      ? `⏱️ Durée : *${wallClockMinutes} min* | 👥 Présents (${session.participants.length}) : ${session.participants.length > 0 ? session.participants.join(', ') : 'Non renseigné'}`
      : `Durée : ${wallClockMinutes} min | Présents (${session.participants.length}) : ${session.participants.length > 0 ? session.participants.join(', ') : 'Non renseigné'}`
  );
  lines.push('');

  // Section 1: Coherence
  lines.push(isWa ? '🎯 *COHÉRENCE DE LA SÉANCE*' : '1. COHÉRENCE DE LA SÉANCE');
  lines.push(coherenceSummary);
  lines.push('');

  // Section 2: Points travaillés
  lines.push(isWa ? '📋 *POINTS TRAVAILLÉS*' : '2. POINTS TRAVAILLÉS');
  for (const insight of axisInsights) {
    lines.push(
      isWa
        ? `▸ *${insight.axis}* (${insight.sharePct} %)`
        : `- ${insight.axis} (${insight.sharePct} %)`
    );
    for (const exo of insight.exercises) {
      const groupPrefix = exo.groupTag ? `[${exo.groupTag}] ` : '';
      const focusSuffix = exo.technicalFocus
        ? ` — Focus : ${exo.technicalFocus}`
        : '';
      const detailsSuffix =
        exo.cleanDetails &&
        exo.cleanDetails.toLowerCase() !== exo.technicalFocus.toLowerCase()
          ? ` (${exo.cleanDetails})`
          : '';
      lines.push(
        `  • ${groupPrefix}${exo.name} (${exo.durationMin} min)${focusSuffix}${detailsSuffix}`
      );
    }
  }
  lines.push('');

  // Section 3: Pourquoi & Ce que ça améliore
  lines.push(
    isWa
      ? '💡 *POURQUOI CES AXES & CE QU’ILS AMÉLIORENT*'
      : '3. POURQUOI CES AXES ET CE QU’ILS AMÉLIORENT'
  );
  for (const insight of axisInsights) {
    lines.push(bold(insight.axis));
    lines.push(`  • Pourquoi : ${insight.whyWorked}`);
    lines.push(`  • Bénéfices en match : ${insight.whatItImproves}`);
  }

  const trimmedNote = coachNote.trim();
  if (trimmedNote) {
    lines.push('');
    lines.push(isWa ? '🗣️ *MOT DU COACH*' : '4. MOT DU COACH');
    lines.push(trimmedNote);
  }

  lines.push('');
  lines.push(
    isWa
      ? 'Bravo à toutes et tous pour l’engagement à la table ! 💪🏓'
      : 'Bravo à toutes et tous pour l’engagement à la table !'
  );

  return {
    text: lines.join('\n'),
    coherenceSummary,
    axisInsights,
    hasMultiLevel,
    wallClockMinutes,
  };
}
