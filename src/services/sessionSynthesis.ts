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
  | 'deplacement'
  | 'incertitude'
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
  if (
    lower.includes('incertitude') ||
    lower.includes('aléatoire') ||
    lower.includes('aleatoire') ||
    lower.includes('lecture') ||
    lower.includes('information')
  ) {
    return 'incertitude';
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
    lower.includes('déplacement') ||
    lower.includes('deplacement') ||
    lower.includes('mobilité') ||
    lower.includes('mobilite')
  ) {
    return 'deplacement';
  }
  if (
    lower.includes('axe 1') ||
    lower.includes('régularité') ||
    lower.includes('regularite') ||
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
 * Generates an offline, concise (strictly <= 5 sentences), WhatsApp-ready French coaching debrief
 * written in the coach's direct spoken tone ("vous / nous / on") and grounded in the specific
 * technical, physical, and tactical signals of the exercises practiced in the session.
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

  // Detect specific session signals from the actual exercises practiced
  const hasWarmupRegul =
    categoriesSet.has('regularite') ||
    /régul|regul|échauff|echauff|mise en route|cd\/cd|rv\/rv|diagonale/.test(
      corpus
    );
  const hasFootwork =
    categoriesSet.has('deplacement') ||
    /falkenberg|déplacement|deplacement|pivot|en 8|jambe|appui/.test(corpus);
  const hasUncertainty =
    categoriesSet.has('incertitude') ||
    /suédois|suedois|japonais|incertitude|aléatoire|aleatoire|lecture/.test(
      corpus
    );
  const hasShortCutServe =
    /coupé court|coupe court|double rebond|service court/.test(corpus);
  const hasSideOutServe = /latéral|lateral|sortant|marteau/.test(corpus);
  const hasAnyServe =
    categoriesSet.has('service_remise') ||
    hasShortCutServe ||
    hasSideOutServe ||
    /service|remise/.test(corpus);
  const hasTopspinCut =
    /balle coupée|balle coupee|poussette/.test(corpus) &&
    /topspin|top spin|démarrage|demarrage|attaque|rotation/.test(corpus);
  const hasAttack =
    categoriesSet.has('demarrage') ||
    hasTopspinCut ||
    /topspin|top spin|démarrage|demarrage|3e balle|3ème balle|flip|initiative/.test(
      corpus
    );
  const hasBlock = /bloc|contre/.test(corpus);
  const hasPicot =
    categoriesSet.has('picot') ||
    /picot|anti-top|anti top|inversion|flottant/.test(corpus);
  const hasThemeMatch =
    categoriesSet.has('matchs') ||
    /match|set|6-6|poussettes obligatoires|fin de set/.test(corpus);

  // Build coherence summary for header pill & opening
  let coherenceSummary: string;
  if (hasAnyServe && hasAttack && hasThemeMatch) {
    coherenceSummary =
      'une progression logique des appuis jusqu’au service, à l’ouverture et à la mise en situation de match';
  } else if (hasPicot && (hasUncertainty || hasAttack)) {
    coherenceSummary =
      'un travail complet mêlant lecture de balle, gestion des effets atypiques et adaptation en jeu';
  } else if (hasWarmupRegul && hasFootwork && hasUncertainty) {
    coherenceSummary =
      'un enchaînement progressif allant du calage technique jusqu’à la mobilité sous incertitude';
  } else if (hasAnyServe && hasAttack) {
    coherenceSummary =
      'un fil conducteur centré sur les premières balles pour prendre l’initiative dès l’ouverture';
  } else if (hasThemeMatch && distinctAxes.size >= 2) {
    coherenceSummary =
      'un travail technique ciblé immédiatement réinvesti dans les matchs à thème';
  } else {
    coherenceSummary =
      'des exercices complémentaires pour relier qualité de geste, déplacements et intentions de jeu';
  }

  const dateLabel = formatShortFrenchDate(session.date);
  const isWa = format === 'whatsapp';
  const multiLevelBit = hasMultiLevel
    ? ' (avec des exercices adaptés Groupes A/B)'
    : '';

  // Sentence 1: Coach opening anchored to the actual focus of THIS session
  const openerThemes: string[] = [];
  if (hasWarmupRegul && hasFootwork) {
    openerThemes.push('le calage du contact de balle et les déplacements');
  } else if (hasWarmupRegul) {
    openerThemes.push('le calage du contact de balle et la régularité');
  } else if (hasFootwork) {
    openerThemes.push('les déplacements et l’équilibre sur les appuis');
  }
  if (hasAnyServe) openerThemes.push('la qualité de service et de remise');
  if (hasTopspinCut) {
    openerThemes.push('le démarrage en topspin sur balle coupée');
  } else if (hasAttack) {
    openerThemes.push('la prise d’initiative et les enchaînements');
  }
  if (hasUncertainty) openerThemes.push('la lecture de balle sous incertitude');
  if (hasPicot) openerThemes.push('l’adaptation face aux picots et anti-top');
  if (openerThemes.length === 0) {
    openerThemes.push('la maîtrise technique et le rythme à la table');
  }

  const sentence1 = `${isWa ? '🏓 ' : ''}Petit debrief de la séance du ${dateLabel}${multiLevelBit}, où nous avons mis l’accent sur ${joinFrenchList(openerThemes.slice(0, 3))}.`;

  // Sentence 2: Technical & physical mechanics grounded in the practiced exercises
  const techPhysBits: string[] = [];
  if (hasFootwork) {
    techPhysBits.push(
      'bien ancrer vos appuis avec de petits pas d’ajustement pour ne pas taper en déplacement'
    );
  } else if (hasWarmupRegul) {
    techPhysBits.push(
      'stabiliser le contact de balle et le replacement en posture équilibrée'
    );
  }
  if (hasUncertainty) {
    techPhysBits.push(
      'casser les automatismes en prenant l’information tôt sur la raquette adverse'
    );
  }
  if (hasTopspinCut) {
    techPhysBits.push(
      'ajuster votre placement en profondeur pour démarrer avec sécurité et rotation sur balle coupée'
    );
  } else if (hasAttack) {
    techPhysBits.push(
      'enchaîner plus proprement vos attaques sans subir la balle'
    );
  }
  if (hasBlock) {
    techPhysBits.push('garder un bloc compact et régulier près de la table');
  }
  if (techPhysBits.length === 0) {
    techPhysBits.push(
      'garder du relâchement, des appuis actifs et un geste maîtrisé sur la durée'
    );
  }

  const sentence2 = `Sur le plan technique et physique, l’idée était de ${joinFrenchList(techPhysBits.slice(0, 2))}.`;

  // Sentence 3: Tactical WHY & connection between exercises
  const tacticalBits: string[] = [];
  if (hasShortCutServe && hasSideOutServe) {
    tacticalBits.push(
      'fermer le jeu avec les services coupés courts pour éviter de vous faire agresser et utiliser les services sortants pour obtenir un retour facile à attaquer'
    );
  } else if (hasShortCutServe) {
    tacticalBits.push(
      'fermer le jeu au service court afin d’empêcher l’adversaire de démarrer fort d’entrée'
    );
  } else if (hasSideOutServe) {
    tacticalBits.push(
      'sortir le receveur de la table au service pour l’orienter vers une zone facile à attaquer'
    );
  } else if (hasAnyServe) {
    tacticalBits.push(
      'mieux maîtriser les premières balles où se joue une grande partie des points'
    );
  }
  if (hasPicot) {
    tacticalBits.push(
      'mieux lire les inversions d’effet et varier vos trajectoires face aux revêtements spéciaux'
    );
  }
  if (hasThemeMatch) {
    tacticalBits.push(
      'appliquer ces intentions directement en match à thème sans attendre la faute adverse'
    );
  } else if (hasAttack && !hasShortCutServe && !hasSideOutServe) {
    tacticalBits.push(
      'prendre l’initiative dès l’ouverture plutôt que de subir l’échange'
    );
  }
  if (tacticalBits.length === 0) {
    tacticalBits.push(
      'donner du sens à chaque coup et construire vos échanges avec des intentions plus claires'
    );
  }

  const sentence3 = `Côté tactique, tout l’enjeu était de ${joinFrenchList(tacticalBits.slice(0, 2))}.`;

  // Sentence 4: Concrete match gains + coach closing (keeps total <= 4-5 sentences!)
  const matchGains: string[] = [];
  if (hasWarmupRegul || hasFootwork) {
    matchGains.push('éliminer des fautes directes');
  }
  if (hasAnyServe) {
    matchGains.push('gagner des points gratuits ou des ouvertures faciles dès le service');
  }
  if (hasAttack) {
    matchGains.push('être plus percutants dès les premières balles');
  }
  if (hasPicot || hasUncertainty) {
    matchGains.push('rester lucides face aux trajectoires imprévues');
  }
  if (hasThemeMatch) {
    matchGains.push('mieux gérer la pression en fin de set');
  }
  if (matchGains.length === 0) {
    matchGains.push('gagner en régularité et en confiance en match');
  }

  const trimmedNote = coachNote.trim();
  const sentences: string[] = [sentence1, sentence2, sentence3];

  if (trimmedNote) {
    const cleanNote = /[.!?]$/.test(trimmedNote)
      ? trimmedNote
      : `${trimmedNote}.`;
    sentences.push(
      `En match, ce travail vous aidera concrètement à ${joinFrenchList(matchGains.slice(0, 2))}.`
    );
    sentences.push(cleanNote);
  } else {
    sentences.push(
      `En match, ce travail vous aidera concrètement à ${joinFrenchList(matchGains.slice(0, 2))} — bravo à tous et à bientôt !`
    );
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
