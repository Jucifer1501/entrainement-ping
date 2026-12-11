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

export interface SessionSynthesisResult {
  text: string;
  coherenceSummary: string;
  sentenceCount: number;
  hasMultiLevel: boolean;
  wallClockMinutes: number;
  axesCount: number;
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
    lower.includes('spécia')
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

function formatShortFrenchDate(dateStr: string): string {
  const isoMatch = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!isoMatch) return dateStr;
  const [, y, m, d] = isoMatch;
  const parsed = new Date(
    Date.UTC(Number(y), Number(m) - 1, Number(d), 12, 0, 0)
  );
  if (Number.isNaN(parsed.getTime())) return dateStr;
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(parsed);
  } catch {
    return `${d}/${m}`;
  }
}

function joinFrenchList(items: readonly string[]): string {
  const unique = Array.from(new Set(items.filter(Boolean)));
  if (unique.length === 0) return '';
  if (unique.length === 1) return unique[0]!;
  if (unique.length === 2) return `${unique[0]} et ${unique[1]}`;
  return `${unique.slice(0, -1).join(', ')} et ${unique[unique.length - 1]}`;
}

export function countSentences(text: string): number {
  const matches = text.trim().match(/[^.!?]+[.!?]+/g);
  return matches ? matches.length : text.trim() ? 1 : 0;
}

/**
 * Generates an ultra-concise (strictly <= 5 sentences), WhatsApp-ready French coaching synthesis
 * covering the technical, physical, and tactical aspects worked across all exercises,
 * their pedagogical coherence, why they were worked, and what they improve in match play.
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
  const categoriesSet = new Set<AxisCategory>();
  const distinctAxes = new Set<string>();
  let hasMultiLevel = false;

  // Aggregate corpus across all exercises (name, axis, technicalFocus, details) for accurate domain signals
  const corpusParts: string[] = [];

  for (const row of session.rows) {
    const axis = row.axis.trim() || 'Thème général';
    distinctAxes.add(axis);
    categoriesSet.add(classifyAxis(axis));

    const { groupTag, cleanDetails } = extractGroupTag(row.details);
    if (groupTag) hasMultiLevel = true;

    const matchedBank = bankByName.get(row.exerciseName.trim().toLowerCase());
    corpusParts.push(
      axis,
      row.exerciseName,
      cleanDetails,
      matchedBank?.technicalFocus ?? '',
      matchedBank?.description ?? ''
    );
  }

  const corpus = corpusParts.join(' ').toLowerCase();

  // 1. Coherence & Progression sentence (Sentence 1)
  let coherenceSummary: string;
  if (
    categoriesSet.has('regularite') &&
    categoriesSet.has('matchs') &&
    categoriesSet.size >= 3
  ) {
    coherenceSummary =
      'une progression complète allant de la mise en route technique jusqu’à la mise en application en situation de match';
  } else if (
    categoriesSet.has('service_remise') &&
    categoriesSet.has('demarrage')
  ) {
    coherenceSummary =
      'un enchaînement cohérent autour des premières balles, du service/remise jusqu’au premier démarrage';
  } else if (
    categoriesSet.has('regularite') &&
    categoriesSet.has('demarrage')
  ) {
    coherenceSummary =
      'un fil conducteur associant stabilité des appuis et qualité de prise d’initiative offensive';
  } else if (categoriesSet.has('matchs') && categoriesSet.size >= 2) {
    coherenceSummary =
      'un travail technique ciblé immédiatement réinvesti en situation de match';
  } else if (categoriesSet.size === 1) {
    coherenceSummary =
      'une séance thématique ciblée pour ancrer des repères solides par la répétition';
  } else {
    coherenceSummary =
      'des axes complémentaires équilibrant maîtrise technique, rythme et adaptation tactique';
  }

  const dateLabel = formatShortFrenchDate(session.date);
  const isWa = format === 'whatsapp';
  const multiLevelSuffix = hasMultiLevel
    ? ' avec un travail différencié Groupes A/B'
    : '';
  const presentMeta =
    session.participants.length > 0
      ? `${wallClockMinutes} min, ${session.participants.length} présents`
      : `${wallClockMinutes} min`;

  const sentence1 = isWa
    ? `🏓 *Séance du ${dateLabel}* (${presentMeta}) : ${coherenceSummary}${multiLevelSuffix}.`
    : `Séance du ${dateLabel} (${presentMeta}) : ${coherenceSummary}${multiLevelSuffix}.`;

  // 2. Technical & Physical synthesis (Sentence 2)
  const physicalThemes: string[] = [];
  if (
    categoriesSet.has('regularite') ||
    /déplacement|deplacement|appui|pivot|falkenberg|jambe/.test(corpus)
  ) {
    physicalThemes.push('les appuis dynamiques et les déplacements');
  }
  if (/replacement|transfert|rythme|soutenu|rapide|rotation/.test(corpus)) {
    physicalThemes.push('la vitesse de replacement');
  }
  if (physicalThemes.length === 0) {
    physicalThemes.push('le rythme et la qualité d’appuis');
  }

  const technicalThemes: string[] = [];
  if (categoriesSet.has('regularite') || /diagonale|contrôle|controle|gamme/.test(corpus)) {
    technicalThemes.push('la régularité de frappe');
  }
  if (categoriesSet.has('service_remise') || /service|remise|poussette/.test(corpus)) {
    technicalThemes.push('la précision du service et de la remise');
  }
  if (categoriesSet.has('demarrage') || /topspin|démarrage|demarrage|flip|frapp/.test(corpus)) {
    technicalThemes.push('la sécurité du démarrage et des enchaînements');
  }
  if (/bloc|contre/.test(corpus)) {
    technicalThemes.push('la solidité du bloc');
  }
  if (technicalThemes.length === 0) {
    technicalThemes.push('la maîtrise technique et le contrôle de balle');
  }

  const sentence2 = isWa
    ? `Sur le plan *technique et physique*, le groupe a travaillé ${joinFrenchList(technicalThemes.slice(0, 3))}, soutenus par ${joinFrenchList(physicalThemes.slice(0, 2))}.`
    : `Sur le plan technique et physique, le groupe a travaillé ${joinFrenchList(technicalThemes.slice(0, 3))}, soutenus par ${joinFrenchList(physicalThemes.slice(0, 2))}.`;

  // 3. Tactical synthesis & WHY these axes were worked (Sentence 3)
  const tacticalThemes: string[] = [];
  if (categoriesSet.has('service_remise') || categoriesSet.has('demarrage')) {
    tacticalThemes.push('prendre l’initiative dès les premières balles');
  }
  if (categoriesSet.has('picot') || /picot|anti-top|inversion|flottant/.test(corpus)) {
    tacticalThemes.push('lire l’inversion d’effet et varier face aux picots/anti-top');
  }
  if (/coude|ligne|zone|placement|court|long/.test(corpus)) {
    tacticalThemes.push('mieux exploiter les zones de gêne adverses');
  }
  if (categoriesSet.has('matchs') || /6-6|pression|fin de set|tactique/.test(corpus)) {
    tacticalThemes.push('construire des schémas clairs sous pression');
  }
  if (tacticalThemes.length === 0) {
    tacticalThemes.push('structurer ses intentions de jeu à la table');
  }

  const sentence3 = isWa
    ? `Côté *tactique*, l’objectif était de ${joinFrenchList(tacticalThemes.slice(0, 2))} pour rendre le jeu plus lisible et plus actif.`
    : `Côté tactique, l’objectif était de ${joinFrenchList(tacticalThemes.slice(0, 2))} pour rendre le jeu plus lisible et plus actif.`;

  // 4. Concrete match improvements (Sentence 4)
  const benefits: string[] = [];
  if (categoriesSet.has('regularite')) {
    benefits.push('moins de fautes directes');
  }
  if (categoriesSet.has('service_remise')) {
    benefits.push('une meilleure lecture des effets adverses');
  }
  if (categoriesSet.has('demarrage')) {
    benefits.push('des attaques plus sûres et mieux enchaînées');
  }
  if (categoriesSet.has('picot')) {
    benefits.push('plus de sérénité face aux jeux atypiques');
  }
  if (categoriesSet.has('matchs')) {
    benefits.push('davantage de lucidité dans les fins de sets');
  }
  if (benefits.length < 2) {
    benefits.push('plus de constance et de confiance en match');
  }

  const sentence4 = isWa
    ? `🎯 *Ce que ça améliore en match* : ${joinFrenchList(benefits.slice(0, 3))} !`
    : `Ce que cela améliore en match : ${joinFrenchList(benefits.slice(0, 3))}.`;

  const sentences = [sentence1, sentence2, sentence3, sentence4];

  const trimmedNote = coachNote.trim();
  if (trimmedNote) {
    const cleanNote = /[.!?]$/.test(trimmedNote)
      ? trimmedNote
      : `${trimmedNote}.`;
    sentences.push(isWa ? `💬 ${cleanNote}` : cleanNote);
  }

  const text = sentences.join('\n\n');

  return {
    text,
    coherenceSummary:
      coherenceSummary.charAt(0).toUpperCase() + coherenceSummary.slice(1) + '.',
    sentenceCount: countSentences(text),
    hasMultiLevel,
    wallClockMinutes,
    axesCount: distinctAxes.size,
  };
}
