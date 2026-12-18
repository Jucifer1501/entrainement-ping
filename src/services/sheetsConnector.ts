import type {
  ActiveStatus,
  ArchivedSessionUpdatePayload,
  BasketSuitability,
  Exercise,
  ExerciseBankData,
  ExerciseInput,
  GroupeCible,
  NiveauCible,
  PicotCompatibility,
  PicotMemoItem,
  Player,
  PlayerInput,
  PreparationItem,
  RubberType,
  SavedSynthesis,
  SessionClosurePayload,
  SessionLogRow,
} from '@/types';
import { getConfiguredSpreadsheetId, googleAuth } from './googleAuth';
import {
  computePlayerAttendance,
  groupArchivedSessions,
  parseParticipantList,
} from './attendance';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export const SHEET_NAMES = {
  PLAYERS: 'Profils joueurs',
  EXERCISES: 'Banque Exo',
  PREPARATION: 'Préparation',
  SESSIONS: 'Séances',
  SYNTHESES: 'Synthèses',
} as const;

export const SHEET_RANGES = {
  PLAYERS: `'${SHEET_NAMES.PLAYERS}'!B4:I100`,
  EXERCISES: `'${SHEET_NAMES.EXERCISES}'!A6:I250`,
  PREPARATION: `'${SHEET_NAMES.PREPARATION}'!B7:I35`,
  SESSIONS: `'${SHEET_NAMES.SESSIONS}'!B7:I500`,
  SYNTHESES: `'${SHEET_NAMES.SYNTHESES}'!A2:D500`,
} as const;

export const EMPTY_EXERCISE_BANK: ExerciseBankData = {
  exercises: [],
  axes: [],
  axisLastRow: {},
  memoStartRow: null,
  picotMemos: [],
};

// Normalization helpers
function parseNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const raw = String(val ?? '')
    .replace(/\u00A0|\u202F/g, ' ')
    .trim();
  if (!raw) return fallback;
  // Extract first numeric token (handles e.g. "1 250 pts", "20 min", "12,5")
  const compact = raw.replace(/(\d)\s+(\d)/g, '$1$2').replace(',', '.');
  const match = compact.match(/-?\d+(\.\d+)?/);
  if (!match) return fallback;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Normalizes dates returned by Google Sheets (DD/MM/YYYY, YYYY-MM-DD, or Excel serial numbers)
 * into ISO YYYY-MM-DD when possible so HTML date inputs and chronological sorting work cleanly.
 */
export function normalizeSheetDate(val: unknown): string {
  if (typeof val === 'number' && Number.isFinite(val) && val > 25000 && val < 80000) {
    // Google Sheets / Excel serial date (days since 1899-12-30)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(val) * 86_400_000;
    return new Date(utcMs).toISOString().slice(0, 10);
  }

  const s = String(val ?? '').trim();
  if (!s) return '';

  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.slice(0, 10);
  }

  // French DD/MM/YYYY or DD-MM-YYYY
  const frMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (frMatch) {
    const [, dd, mm, yyyy] = frMatch;
    return `${yyyy}-${mm!.padStart(2, '0')}-${dd!.padStart(2, '0')}`;
  }

  return s;
}

function normalizeRubber(val: unknown): RubberType {
  const s = String(val ?? '').trim().toLowerCase();
  if (s.includes('picot')) return 'Picot long';
  if (s.includes('anti')) return 'Anti-top';
  if (s.includes('soft')) return 'Soft';
  return 'BS';
}

function normalizeActive(val: unknown): ActiveStatus {
  const s = String(val ?? '').trim().toLowerCase();
  return s === 'non' || s === 'false' || s === '0' ? 'Non' : 'Oui';
}

function normalizeBasket(val: unknown): BasketSuitability {
  const s = String(val ?? '').trim().toLowerCase();
  if (s === 'oui') return 'Oui';
  if (s.includes('possible')) return 'Possible';
  return 'Non adapté';
}

function normalizePicotCompatibility(val: unknown): PicotCompatibility {
  const s = String(val ?? '').trim().toLowerCase();
  if (s.includes('spécifique') || s.includes('specifique')) {
    return 'Spécifique Picot';
  }
  if (s.includes('non')) return 'Non adapté';
  if (s.includes('à adapter') || s.includes('a adapter')) return 'À adapter';
  return 'Adapté';
}

export function normalizeNiveauCible(val: unknown): NiveauCible {
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return 'Tous niveaux';
  if (s.includes('débutant') || s.includes('debutant')) return 'Débutant';
  if (s.includes('intermédiaire') || s.includes('intermediaire')) {
    return 'Intermédiaire';
  }
  if (s.includes('confirmé') || s.includes('confirme') || s.includes('avancé')) {
    return 'Confirmé';
  }
  return 'Tous niveaux';
}

export function normalizeGroupeCible(val: unknown): GroupeCible {
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return 'Tous';
  if (s.includes('groupe a') || s.includes('confirmé') || s.includes('confirme')) {
    return 'Groupe A (Confirmés)';
  }
  if (s.includes('groupe b') || s.includes('débutant') || s.includes('debutant')) {
    return 'Groupe B (Débutants)';
  }
  return 'Tous';
}

function isRowEmpty(row: unknown[] | undefined): boolean {
  if (!row || row.length === 0) return true;
  return row.every((cell) => String(cell ?? '').trim() === '');
}

// ============================================================================
// Pure Parsers (exported for unit tests)
// ============================================================================

export function parsePlayersRows(rows: unknown[][]): Player[] {
  const players: Player[] = [];
  rows.forEach((row, idx) => {
    const rowIndex = 4 + idx; // B4:I100 -> row 4 is index 0
    if (isRowEmpty(row)) return;
    const id = String(row[0] ?? '').trim();
    const name = String(row[1] ?? '').trim();
    if (!id && !name) return;
    // Skip accidental summary/footer rows (e.g. "Total" without player name)
    if (!name && /^(total|moyenne|effectif)/i.test(id)) return;

    players.push({
      rowIndex,
      id: id || `J-R${rowIndex}`,
      name: name || id,
      pointsFftt: parseNumber(row[2], 500),
      forehandRubber: normalizeRubber(row[3]),
      backhandRubber: normalizeRubber(row[4]),
      playStyle: String(row[5] ?? '').trim(),
      participations: parseNumber(row[6], 0),
      active: normalizeActive(row[7]),
    });
  });
  return players;
}

function isMemoHeaderRow(row: unknown[]): boolean {
  const joined = row.map((c) => String(c ?? '').trim()).join(' ').toUpperCase();
  return (
    joined.includes('MÉMO TECHNIQUE') ||
    joined.includes('MEMO TECHNIQUE') ||
    joined.includes('CONSEILS PICOT')
  );
}

/**
 * Detects generic section/axis headings (e.g. "AXE 1", "AXE 2 : ...", "AX 2", "🔥 AXE 3 - ...",
 * "MATCHS & SITUATIONS DE JEU") that must NEVER be treated or counted as real exercises.
 */
export function isGenericAxisLabel(raw: string): boolean {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .trim()
    .toUpperCase();

  if (!cleaned) return false;

  if (/^AXE?\s*\d+(?:\b|\s*[:\-–—.])/.test(cleaned)) return true;
  if (/^AXE?\s*[:\-–—]/.test(cleaned)) return true;
  if (/^AXE?\s*$/.test(cleaned)) return true;

  if (
    /^MATCHS?\s*(?:&|ET)\s*SITUATIONS?(?:\s+DE\s+JEU)?$/.test(cleaned) ||
    cleaned === 'SITUATIONS DE JEU' ||
    cleaned === 'MATCHS A THEME'
  ) {
    return true;
  }

  return false;
}

export function isRealExercise(exo: Pick<Exercise, 'id' | 'name'>): boolean {
  const name = exo.name.trim();
  if (!name) return false;
  if (isGenericAxisLabel(name)) return false;
  return true;
}

function isAxisSectionHeaderRow(row: unknown[]): boolean {
  const colA = String(row[0] ?? '').trim();
  const colB = String(row[1] ?? '').trim();
  const colC = String(row[2] ?? '').trim();
  const colD = String(row[3] ?? '').trim();
  const colE = String(row[4] ?? '').trim();

  // If the "exercise name" cell itself is a generic axis heading (AXE 1, AX 2, etc.)
  if (colC && isGenericAxisLabel(colC)) {
    return true;
  }

  // Real exercises normally have an EXO-xxx code in column A and a real name in col C
  if (/^EXO-\d+/i.test(colA)) {
    return colC === '' && isGenericAxisLabel(colB);
  }

  if (isGenericAxisLabel(colA)) return true;
  if (!colC && isGenericAxisLabel(colB)) return true;

  // Banner/divider row with only one filled cell across A..C and no focus/description
  if (!colD && !colE) {
    const filledHeaderCells = [colA, colB, colC].filter(Boolean);
    if (filledHeaderCells.length === 1) {
      return true;
    }
  }

  return false;
}

export function parseExerciseBankRows(rows: unknown[][]): ExerciseBankData {
  const exercises: Exercise[] = [];
  const axesSet = new Set<string>();
  const axisLastRow: Record<string, number> = {};
  const picotMemos: PicotMemoItem[] = [];

  let currentSection = '';
  let memoStartRow: number | null = null;

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx] ?? [];
    const rowIndex = 6 + idx; // A6:H250 -> row 6 is index 0

    if (memoStartRow !== null) {
      if (!isRowEmpty(row)) {
        const nonEmptyCells = row
          .map((c) => String(c ?? '').trim())
          .filter(Boolean);
        if (nonEmptyCells.length === 1) {
          picotMemos.push({
            rowIndex,
            title: 'Conseil Picot',
            content: nonEmptyCells[0]!,
          });
        } else if (nonEmptyCells.length >= 2) {
          picotMemos.push({
            rowIndex,
            title: nonEmptyCells[0]!,
            content: nonEmptyCells.slice(1).join(' — '),
          });
        }
      }
      continue;
    }

    if (isRowEmpty(row)) continue;

    if (isMemoHeaderRow(row)) {
      memoStartRow = rowIndex;
      continue;
    }

    if (isAxisSectionHeaderRow(row)) {
      const headerLabel =
        String(row[0] ?? '').trim() ||
        String(row[1] ?? '').trim() ||
        String(row[2] ?? '').trim();
      if (headerLabel) {
        currentSection = headerLabel;
        axesSet.add(headerLabel);
        if (axisLastRow[headerLabel] === undefined) {
          axisLastRow[headerLabel] = rowIndex;
        }
      }
      continue;
    }

    const id = String(row[0] ?? '').trim();
    const axisCol = String(row[1] ?? '').trim();
    const name = String(row[2] ?? '').trim();

    if (!id && !name) continue;
    // Skip repeated column header rows inside Banque Exo
    if (
      id.toLowerCase() === 'id_exo' ||
      name.toLowerCase().startsWith('nom / thème') ||
      name.toLowerCase().startsWith('nom / theme')
    ) {
      continue;
    }
    // Skip stray non-exercise lines (no EXO code and no exercise name)
    if (!/^EXO-\d+/i.test(id) && !name) continue;

    const resolvedName = name || id;
    if (isGenericAxisLabel(resolvedName)) {
      currentSection = resolvedName;
      axesSet.add(resolvedName);
      if (axisLastRow[resolvedName] === undefined) {
        axisLastRow[resolvedName] = rowIndex;
      }
      continue;
    }

    const resolvedAxis = axisCol || currentSection || 'Général';
    axesSet.add(resolvedAxis);
    axisLastRow[resolvedAxis] = rowIndex;
    if (currentSection && currentSection !== resolvedAxis) {
      axisLastRow[currentSection] = rowIndex;
    }

    exercises.push({
      rowIndex,
      id: id || `EXO-R${rowIndex}`,
      axis: resolvedAxis,
      sectionTitle: currentSection || resolvedAxis,
      name: resolvedName,
      technicalFocus: String(row[3] ?? '').trim(),
      description: String(row[4] ?? '').trim(),
      basketSuitability: normalizeBasket(row[5]),
      picotCompatibility: normalizePicotCompatibility(row[6]),
      nbRealises: parseNumber(row[7], 0),
      niveauCible: normalizeNiveauCible(row[8]),
    });
  }

  return {
    exercises,
    axes: Array.from(axesSet),
    axisLastRow,
    memoStartRow,
    picotMemos,
  };
}

export function parsePreparationRows(rows: unknown[][]): PreparationItem[] {
  const items: PreparationItem[] = [];
  rows.forEach((row, idx) => {
    if (isRowEmpty(row)) return;
    const exerciseName = String(row[3] ?? '').trim();
    const axis = String(row[2] ?? '').trim();
    if (!exerciseName && !axis) return;

    items.push({
      localId: `prep-sheet-${7 + idx}`,
      date:
        normalizeSheetDate(row[0]) || new Date().toISOString().slice(0, 10),
      order: parseNumber(row[1], items.length + 1),
      axis,
      exerciseName,
      durationMin: parseNumber(row[4], 15),
      objectives: String(row[5] ?? '').trim(),
      exerciseId: String(row[6] ?? '').trim(),
      groupeCible: normalizeGroupeCible(row[7]),
    });
  });
  return items;
}

export function parseSessionRows(rows: unknown[][]): SessionLogRow[] {
  const sessions: SessionLogRow[] = [];
  rows.forEach((row, idx) => {
    const rowIndex = 7 + idx; // B7:I500 -> row 7 is index 0
    if (isRowEmpty(row)) return;
    const date = normalizeSheetDate(row[0]);
    const exerciseName = String(row[3] ?? '').trim();
    if (!date && !exerciseName) return;

    const rawParticipants = String(row[6] ?? '').trim();
    const participants = parseParticipantList(rawParticipants);

    sessions.push({
      rowIndex,
      date,
      order: parseNumber(row[1], 1),
      axis: String(row[2] ?? '').trim(),
      exerciseName,
      durationMin: parseNumber(row[4], 0),
      details: String(row[5] ?? '').trim(),
      participants,
      sessionId: String(row[7] ?? '').trim(),
    });
  });
  return sessions;
}

export function computeNextCode(
  existingIds: readonly string[],
  prefix: string
): string {
  let maxNum = 0;
  const regex = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  for (const id of existingIds) {
    const match = id.trim().match(regex);
    if (match?.[1]) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
}

export function findFirstFreeRow(
  rows: unknown[][],
  startRow1Based: number,
  requiredColumns?: readonly number[]
): number {
  let lastNonEmptyOffset = -1;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const hasContent = requiredColumns
      ? Boolean(
          row &&
            requiredColumns.some(
              (colIdx) => String(row[colIdx] ?? '').trim() !== ''
            )
        )
      : !isRowEmpty(row);
    if (hasContent) {
      lastNonEmptyOffset = i;
    }
  }
  return startRow1Based + lastNonEmptyOffset + 1;
}

// ============================================================================
// HTTP Helpers
// ============================================================================

async function extractSheetsErrorMessage(response: Response): Promise<string> {
  const raw = await response.text().catch(() => '');
  let detail = raw || response.statusText;
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    if (parsed.error?.message) {
      detail = parsed.error.message;
    }
  } catch {
    // Keep raw text
  }

  if (response.status === 403) {
    return `Accès refusé (403) au classeur Google Sheets. Vérifiez que votre compte Google a accès en écriture au classeur et que l’API Google Sheets est activée. Détail : ${detail}`;
  }
  if (response.status === 404) {
    return `Classeur Google Sheets introuvable (404). Vérifiez NEXT_PUBLIC_SPREADSHEET_ID. Détail : ${detail}`;
  }
  if (response.status === 400) {
    return `Plage ou nom d’onglet invalide (400) : vérifiez les 4 onglets (Profils joueurs, Banque Exo, Préparation, Séances). Détail : ${detail}`;
  }
  return `Google Sheets API (${response.status}) : ${detail}`;
}

const SHEETS_FETCH_TIMEOUT_MS = 15_000;

async function sheetsFetch<T>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  const token = await googleAuth.ensureValidToken();
  const spreadsheetId = getConfiguredSpreadsheetId();
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}${path}`;

  const controller = new AbortController();
  const timeoutId =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), SHEETS_FETCH_TIMEOUT_MS)
      : null;

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers ?? {}),
      },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(
        'Délai de réponse Google Sheets dépassé (15 s). Vérifiez votre connexion réseau.'
      );
    }
    throw err;
  } finally {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
  }

  if (response.status === 401 && retryOn401) {
    await googleAuth.forceRefreshToken();
    return sheetsFetch<T>(path, options, false);
  }

  if (!response.ok) {
    throw new Error(await extractSheetsErrorMessage(response));
  }

  return (await response.json()) as T;
}

// ============================================================================
// CRUD Operations
// ============================================================================

export function parseSynthesisRows(
  rows: unknown[][]
): Record<string, SavedSynthesis> {
  const result: Record<string, SavedSynthesis> = {};
  rows.forEach((row, idx) => {
    const rowIndex = 2 + idx; // A2:D500 -> row 2 is index 0
    if (isRowEmpty(row)) return;
    const sessionKey = String(row[0] ?? '').trim();
    const date = normalizeSheetDate(row[1]);
    const text = String(row[2] ?? '').trim();
    const updatedAt = String(row[3] ?? '').trim();
    if (!sessionKey || !text) return;

    result[sessionKey] = {
      sessionKey,
      date,
      text,
      updatedAt,
      rowIndex,
    };
  });
  return result;
}

export interface FullSheetSnapshot {
  players: Player[];
  exerciseBank: ExerciseBankData;
  preparation: PreparationItem[];
  sessions: SessionLogRow[];
  syntheses: Record<string, SavedSynthesis>;
}

export async function fetchAllSheetData(): Promise<FullSheetSnapshot> {
  const ranges = [
    SHEET_RANGES.PLAYERS,
    SHEET_RANGES.EXERCISES,
    SHEET_RANGES.PREPARATION,
    SHEET_RANGES.SESSIONS,
  ]
    .map((r) => `ranges=${encodeURIComponent(r)}`)
    .join('&');

  const data = await sheetsFetch<{
    valueRanges?: Array<{ values?: unknown[][] }>;
  }>(
    `/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`
  );

  const vr = data.valueRanges ?? [];
  const players = parsePlayersRows(vr[0]?.values ?? []);
  const exerciseBank = parseExerciseBankRows(vr[1]?.values ?? []);
  const preparation = parsePreparationRows(vr[2]?.values ?? []);
  const sessions = parseSessionRows(vr[3]?.values ?? []);

  // Optional 5th tab 'Synthèses' (created automatically on first saved synthesis)
  let syntheses: Record<string, SavedSynthesis> = {};
  try {
    const rawSyntheses = await getRawRange(SHEET_RANGES.SYNTHESES);
    syntheses = parseSynthesisRows(rawSyntheses);
  } catch {
    // Tab 'Synthèses' doesn't exist yet — safe empty map
    syntheses = {};
  }

  return { players, exerciseBank, preparation, sessions, syntheses };
}

async function getRawRange(range: string): Promise<unknown[][]> {
  const data = await sheetsFetch<{ values?: unknown[][] }>(
    `/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`
  );
  return data.values ?? [];
}

async function getSheetNumericId(sheetTitle: string): Promise<number> {
  const meta = await sheetsFetch<{
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  }>('?fields=sheets.properties(sheetId,title)');

  const found = meta.sheets?.find((s) => s.properties?.title === sheetTitle);
  if (found?.properties?.sheetId === undefined) {
    throw new Error(`Onglet "${sheetTitle}" introuvable dans le classeur.`);
  }
  return found.properties.sheetId;
}

/**
 * Adds a new player in 'Profils joueurs'!B{nextFreeRow}:I{nextFreeRow} using values.update.
 */
export async function addPlayerToSheet(input: PlayerInput): Promise<Player> {
  const existingRows = await getRawRange(SHEET_RANGES.PLAYERS);
  const existingPlayers = parsePlayersRows(existingRows);
  // Check only ID_Joueur (col B = idx 0) and Nom (col C = idx 1) so pre-filled dropdowns/formulas in H/I don't block insertion
  const nextRow = findFirstFreeRow(existingRows, 4, [0, 1]);
  if (nextRow > 100) {
    throw new Error('Plage Profils joueurs (B4:I100) pleine.');
  }

  const newId = computeNextCode(
    existingPlayers.map((p) => p.id),
    'J'
  );

  const rowValues = [
    [
      newId,
      input.name.trim(),
      input.pointsFftt,
      input.forehandRubber,
      input.backhandRubber,
      input.playStyle.trim(),
      0,
      input.active,
    ],
  ];

  const targetRange = `'${SHEET_NAMES.PLAYERS}'!B${nextRow}:I${nextRow}`;
  await sheetsFetch(
    `/values/${encodeURIComponent(targetRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ range: targetRange, values: rowValues }),
    }
  );

  return {
    rowIndex: nextRow,
    id: newId,
    name: input.name.trim(),
    pointsFftt: input.pointsFftt,
    forehandRubber: input.forehandRubber,
    backhandRubber: input.backhandRubber,
    playStyle: input.playStyle.trim(),
    participations: 0,
    active: input.active,
  };
}

/**
 * Updates an existing player row in 'Profils joueurs'!B{rowIndex}:I{rowIndex}.
 */
export async function updatePlayerInSheet(player: Player): Promise<Player> {
  if (player.rowIndex < 4) {
    throw new Error('Index de ligne invalide pour Profils joueurs (< 4).');
  }

  const targetRange = `'${SHEET_NAMES.PLAYERS}'!B${player.rowIndex}:I${player.rowIndex}`;
  const rowValues = [
    [
      player.id,
      player.name.trim(),
      player.pointsFftt,
      player.forehandRubber,
      player.backhandRubber,
      player.playStyle.trim(),
      player.participations,
      player.active,
    ],
  ];

  await sheetsFetch(
    `/values/${encodeURIComponent(targetRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ range: targetRange, values: rowValues }),
    }
  );

  return player;
}

/**
 * Pure helper that removes a target player and builds a bounded B4:I{endRow} matrix
 * compacting remaining players and clearing the freed trailing row(s) with empty strings.
 * Never touches rows 1..3, col A, or cols J+.
 */
export function buildPlayersAfterDeleteMatrix(
  existingPlayers: readonly Player[],
  playerId: string,
  expectedRowIndex?: number
): {
  remaining: Player[];
  matrix: (string | number)[][];
  endRow1Based: number;
  removed: boolean;
} {
  const targetIdx = existingPlayers.findIndex((p) =>
    expectedRowIndex !== undefined
      ? p.id === playerId && p.rowIndex === expectedRowIndex
      : p.id === playerId
  );
  const fallbackIdx =
    targetIdx >= 0
      ? targetIdx
      : existingPlayers.findIndex((p) => p.id === playerId);

  if (fallbackIdx < 0) {
    return {
      remaining: [...existingPlayers],
      matrix: [],
      endRow1Based: 4,
      removed: false,
    };
  }

  const maxExistingRow = existingPlayers.reduce(
    (max, p) => Math.max(max, p.rowIndex),
    4
  );

  const remaining: Player[] = existingPlayers
    .filter((_, idx) => idx !== fallbackIdx)
    .map((p, idx) => ({
      ...p,
      rowIndex: 4 + idx,
    }));

  const matrix: (string | number)[][] = remaining.map((p) => [
    p.id,
    p.name.trim(),
    p.pointsFftt,
    p.forehandRubber,
    p.backhandRubber,
    p.playStyle.trim(),
    p.participations,
    p.active,
  ]);

  const totalRowsToWrite = Math.max(matrix.length, maxExistingRow - 4 + 1);
  while (matrix.length < totalRowsToWrite) {
    matrix.push(['', '', '', '', '', '', '', '']);
  }

  return {
    remaining,
    matrix,
    endRow1Based: 4 + matrix.length - 1,
    removed: true,
  };
}

/**
 * Deletes a player safely inside 'Profils joueurs'!B4:I{endRow} without using deleteDimension,
 * preserving headers (rows 1..3), column A, and any lateral columns J+.
 */
export async function deletePlayerFromSheet(
  playerId: string,
  expectedRowIndex?: number
): Promise<Player[]> {
  const rawRows = await getRawRange(SHEET_RANGES.PLAYERS);
  const existingPlayers = parsePlayersRows(rawRows);
  const { remaining, matrix, endRow1Based, removed } =
    buildPlayersAfterDeleteMatrix(existingPlayers, playerId, expectedRowIndex);

  if (!removed || matrix.length === 0) {
    return existingPlayers;
  }

  const targetRange = `'${SHEET_NAMES.PLAYERS}'!B4:I${endRow1Based}`;
  await sheetsFetch(
    `/values/${encodeURIComponent(targetRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ range: targetRange, values: matrix }),
    }
  );

  return remaining;
}

/**
 * Inserts a new physical row at the end of the chosen Axis section in 'Banque Exo'
 * via spreadsheets.batchUpdate (insertDimension), strictly above the Picot Memo block,
 * then writes the exercise values to A{insertRow}:H{insertRow}.
 */
export async function addExerciseToSheet(
  input: ExerciseInput
): Promise<ExerciseBankData> {
  const existingRows = await getRawRange(SHEET_RANGES.EXERCISES);
  const bank = parseExerciseBankRows(existingRows);
  const newId = computeNextCode(
    bank.exercises.map((e) => e.id),
    'EXO'
  );

  let insertRow1Based: number;
  const knownAxisEnd = bank.axisLastRow[input.axis];

  if (knownAxisEnd !== undefined) {
    insertRow1Based = knownAxisEnd + 1;
  } else if (bank.memoStartRow !== null) {
    insertRow1Based = Math.max(6, bank.memoStartRow - 1);
  } else {
    insertRow1Based = findFirstFreeRow(existingRows, 6);
  }

  // Never insert inside or below the Picot Memo block
  if (bank.memoStartRow !== null && insertRow1Based > bank.memoStartRow) {
    insertRow1Based = bank.memoStartRow;
  }

  const sheetId = await getSheetNumericId(SHEET_NAMES.EXERCISES);

  await sheetsFetch(':batchUpdate', {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          insertDimension: {
            range: {
              sheetId,
              dimension: 'ROWS',
              startIndex: insertRow1Based - 1,
              endIndex: insertRow1Based,
            },
            inheritFromBefore: insertRow1Based > 6,
          },
        },
      ],
    }),
  });

  const targetRange = `'${SHEET_NAMES.EXERCISES}'!A${insertRow1Based}:I${insertRow1Based}`;
  const rowValues = [
    [
      newId,
      input.axis.trim(),
      input.name.trim(),
      input.technicalFocus.trim(),
      input.description.trim(),
      input.basketSuitability,
      input.picotCompatibility,
      0,
      input.niveauCible ?? 'Tous niveaux',
    ],
  ];

  await sheetsFetch(
    `/values/${encodeURIComponent(targetRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ range: targetRange, values: rowValues }),
    }
  );

  const refreshedRows = await getRawRange(SHEET_RANGES.EXERCISES);
  return parseExerciseBankRows(refreshedRows);
}

/**
 * Updates an existing exercise in 'Banque Exo'!A{rowIndex}:H{rowIndex}.
 */
export async function updateExerciseInSheet(
  exercise: Exercise
): Promise<Exercise> {
  if (exercise.rowIndex < 6) {
    throw new Error('Index de ligne invalide pour Banque Exo (< 6).');
  }

  const targetRange = `'${SHEET_NAMES.EXERCISES}'!A${exercise.rowIndex}:I${exercise.rowIndex}`;
  const rowValues = [
    [
      exercise.id,
      exercise.axis.trim(),
      exercise.name.trim(),
      exercise.technicalFocus.trim(),
      exercise.description.trim(),
      exercise.basketSuitability,
      exercise.picotCompatibility,
      exercise.nbRealises,
      exercise.niveauCible ?? 'Tous niveaux',
    ],
  ];

  await sheetsFetch(
    `/values/${encodeURIComponent(targetRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ range: targetRange, values: rowValues }),
    }
  );

  return exercise;
}

/**
 * Pure helper locating the exact live 1-based row index of an exercise in 'Banque Exo'
 * while enforcing strict safety bounds (rowIndex >= 6 and strictly above memoStartRow).
 */
export function findExerciseRowForDelete(
  bank: ExerciseBankData,
  target: { id: string; name: string; rowIndex?: number }
): number | null {
  const normName = target.name.trim().toLowerCase();
  const isSafeRow = (rowIndex: number): boolean =>
    rowIndex >= 6 &&
    (bank.memoStartRow === null || rowIndex < bank.memoStartRow);

  // 1. Exact match on id + name + rowIndex
  if (target.rowIndex !== undefined) {
    const exact = bank.exercises.find(
      (e) =>
        e.id === target.id &&
        e.rowIndex === target.rowIndex &&
        e.name.trim().toLowerCase() === normName
    );
    if (exact && isSafeRow(exact.rowIndex)) return exact.rowIndex;
  }

  // 2. Match on id + name (handles shifted rows)
  const byIdAndName = bank.exercises.find(
    (e) => e.id === target.id && e.name.trim().toLowerCase() === normName
  );
  if (byIdAndName && isSafeRow(byIdAndName.rowIndex)) {
    return byIdAndName.rowIndex;
  }

  // 3. Unique match on id
  const byId = bank.exercises.filter((e) => e.id === target.id);
  if (byId.length === 1 && isSafeRow(byId[0]!.rowIndex)) {
    return byId[0]!.rowIndex;
  }

  // 4. Unique match on name
  const byName = bank.exercises.filter(
    (e) => e.name.trim().toLowerCase() === normName
  );
  if (byName.length === 1 && isSafeRow(byName[0]!.rowIndex)) {
    return byName[0]!.rowIndex;
  }

  return null;
}

/**
 * Deletes a single exercise row from 'Banque Exo' via batchUpdate deleteDimension
 * (symmetric inverse of addExerciseToSheet's insertDimension), strictly verifying the
 * live row is a real exercise (>= row 6 and strictly above the Picot Memo block).
 */
export async function deleteExerciseFromSheet(target: {
  id: string;
  name: string;
  rowIndex?: number;
}): Promise<ExerciseBankData> {
  const existingRows = await getRawRange(SHEET_RANGES.EXERCISES);
  const bank = parseExerciseBankRows(existingRows);
  const liveRow = findExerciseRowForDelete(bank, target);

  if (liveRow === null) {
    return bank;
  }

  const sheetId = await getSheetNumericId(SHEET_NAMES.EXERCISES);

  await sheetsFetch(':batchUpdate', {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId,
              dimension: 'ROWS',
              startIndex: liveRow - 1,
              endIndex: liveRow,
            },
          },
        },
      ],
    }),
  });

  const refreshedRows = await getRawRange(SHEET_RANGES.EXERCISES);
  return parseExerciseBankRows(refreshedRows);
}

/**
 * Saves preparation plan strictly inside 'Préparation'!B7:I35.
 * NEVER writes above row 7 (rows 2–4 hold formula KPIs).
 */
export async function savePreparationToSheet(
  items: readonly PreparationItem[]
): Promise<void> {
  if (items.length > 29) {
    throw new Error(
      'Maximum 29 lignes dans Préparation (plage strictement bornée B7:I35).'
    );
  }

  await sheetsFetch(
    `/values/${encodeURIComponent(SHEET_RANGES.PREPARATION)}:clear`,
    { method: 'POST', body: '{}' }
  );

  if (items.length === 0) return;

  const endRow = 6 + items.length;
  const targetRange = `'${SHEET_NAMES.PREPARATION}'!B7:I${endRow}`;
  const values = items.map((item, idx) => [
    item.date,
    item.order > 0 ? item.order : idx + 1,
    item.axis,
    item.exerciseName,
    item.durationMin,
    item.objectives,
    item.exerciseId,
    item.groupeCible ?? 'Tous',
  ]);

  await sheetsFetch(
    `/values/${encodeURIComponent(targetRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ range: targetRange, values }),
    }
  );
}

export interface AtomicCloseResult {
  alreadyArchived: boolean;
  writtenRange?: string;
}

/**
 * Atomically archives a finished session with full idempotency via ID_Session:
 * 1. Verifies ID_Session does not already exist in 'Séances'!B7:I500.
 * 2. Executes a SINGLE values:batchUpdate writing:
 *    - 'Séances'!B{firstFreeRow}:I{endRow} (NEVER uses append, preserves lateral col K+ blocks)
 *    - 'Profils joueurs'!H{row} (+1 participation per present player)
 *    - 'Banque Exo'!H{row} (+1 nbRealises per completed exercise)
 */
export async function closeSessionAtomic(
  payload: SessionClosurePayload
): Promise<AtomicCloseResult> {
  const completedExercises = payload.exercises.filter((e) => e.completed);
  if (completedExercises.length === 0) {
    throw new Error('Aucun exercice validé à archiver.');
  }

  const snapshot = await fetchAllSheetData();

  const existsAlready = snapshot.sessions.some(
    (row) => row.sessionId.trim() === payload.sessionId.trim()
  );
  if (existsAlready) {
    return { alreadyArchived: true };
  }

  const rawSessions = await getRawRange(SHEET_RANGES.SESSIONS);
  // Check Date (col B = idx 0) and Exercice (col E = idx 3) so pre-formatted rows don't skip lines
  const firstFreeRow = findFirstFreeRow(rawSessions, 7, [0, 3]);
  const endRow = firstFreeRow + completedExercises.length - 1;

  if (endRow > 500) {
    throw new Error('Plage Séances (B7:I500) pleine.');
  }

  const participantsLabel = payload.presentPlayerNames.join(', ');
  const seancesRange = `'${SHEET_NAMES.SESSIONS}'!B${firstFreeRow}:I${endRow}`;
  const seancesValues = completedExercises.map((exo, idx) => {
    const groupTag =
      exo.groupeCible && exo.groupeCible !== 'Tous'
        ? `[${exo.groupeCible}]`
        : '';
    const trimmedDetails = exo.details.trim();
    const formattedDetails =
      groupTag && !trimmedDetails.startsWith(groupTag)
        ? trimmedDetails
          ? `${groupTag} ${trimmedDetails}`
          : groupTag
        : trimmedDetails;

    return [
      payload.date,
      exo.slotOrder ?? idx + 1,
      exo.axis,
      exo.exerciseName,
      exo.durationMin,
      formattedDetails,
      participantsLabel,
      payload.sessionId,
    ];
  });

  const batchData: Array<{
    range: string;
    values: Array<Array<string | number>>;
  }> = [
    {
      range: seancesRange,
      values: seancesValues,
    },
  ];

  const presentIdSet = new Set(payload.presentPlayerIds);
  for (const player of snapshot.players) {
    if (presentIdSet.has(player.id) && player.rowIndex >= 4) {
      batchData.push({
        range: `'${SHEET_NAMES.PLAYERS}'!H${player.rowIndex}`,
        values: [[player.participations + 1]],
      });
    }
  }

  // Increment Nb réalisés (+1) for every distinct exercise played (including both Groupe A and Groupe B variants)
  const distinctCompletedRows = new Set<number>();
  for (const exo of completedExercises) {
    let targetRow = exo.exerciseRowIndex;
    if (targetRow === null && exo.exerciseId) {
      const matched =
        snapshot.exerciseBank.exercises.find(
          (b) =>
            b.id === exo.exerciseId &&
            (!exo.exerciseName || b.name === exo.exerciseName)
        ) ??
        snapshot.exerciseBank.exercises.find((b) => b.id === exo.exerciseId);
      targetRow = matched?.rowIndex ?? null;
    }
    if (targetRow !== null && targetRow >= 6) {
      distinctCompletedRows.add(targetRow);
    }
  }

  for (const bankExo of snapshot.exerciseBank.exercises) {
    if (distinctCompletedRows.has(bankExo.rowIndex) && bankExo.rowIndex >= 6) {
      batchData.push({
        range: `'${SHEET_NAMES.EXERCISES}'!H${bankExo.rowIndex}`,
        values: [[bankExo.nbRealises + 1]],
      });
    }
  }

  await sheetsFetch('/values:batchUpdate', {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: batchData,
    }),
  });

  return {
    alreadyArchived: false,
    writtenRange: seancesRange,
  };
}

/** French alias for closeSessionAtomic */
export const cloturerSeanceAtomique = closeSessionAtomic;

/**
 * Ensures the dedicated 'Synthèses' tab exists (auto-created with headers on first save),
 * then upserts the saved synthesis row cleanly without ever touching the 4 main sheets.
 */
async function ensureSynthesesTabExists(): Promise<void> {
  const meta = await sheetsFetch<{
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  }>('?fields=sheets.properties(sheetId,title)');

  const exists = meta.sheets?.some(
    (s) => s.properties?.title === SHEET_NAMES.SYNTHESES
  );
  if (exists) return;

  await sheetsFetch(':batchUpdate', {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          addSheet: {
            properties: {
              title: SHEET_NAMES.SYNTHESES,
            },
          },
        },
      ],
    }),
  });

  const headerRange = `'${SHEET_NAMES.SYNTHESES}'!A1:D1`;
  await sheetsFetch(
    `/values/${encodeURIComponent(headerRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: headerRange,
        values: [['ID_Session', 'Date', 'Synthèse', 'Modifié le']],
      }),
    }
  );
}

export async function saveSynthesisToSheet(
  synthesis: SavedSynthesis
): Promise<SavedSynthesis> {
  await ensureSynthesesTabExists();
  const existingRows = await getRawRange(SHEET_RANGES.SYNTHESES);
  const existingMap = parseSynthesisRows(existingRows);

  const existing = existingMap[synthesis.sessionKey];
  const targetRow =
    existing?.rowIndex ?? findFirstFreeRow(existingRows, 2, [0]);

  if (targetRow > 500) {
    throw new Error('Plage Synthèses (A2:D500) pleine.');
  }

  const targetRange = `'${SHEET_NAMES.SYNTHESES}'!A${targetRow}:D${targetRow}`;
  const updatedAt = synthesis.updatedAt || new Date().toISOString();

  await sheetsFetch(
    `/values/${encodeURIComponent(targetRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: targetRange,
        values: [[synthesis.sessionKey, synthesis.date, synthesis.text, updatedAt]],
      }),
    }
  );

  return {
    ...synthesis,
    updatedAt,
    rowIndex: targetRow,
  };
}

// ============================================================================
// Pure helpers for editing archived sessions (exported for unit tests)
// ============================================================================

export function sessionRowKey(row: Pick<SessionLogRow, 'sessionId' | 'date'>): string {
  return row.sessionId.trim() || `DATE-${row.date}`;
}

export function formatArchivedExerciseDetails(
  details: string,
  groupeCible: string | undefined
): string {
  const trimmed = details.trim();
  const withoutExistingTag = trimmed.replace(
    /^\[(Groupe A \(Confirmés\)|Groupe B \(Débutants\))\]\s*/i,
    ''
  );
  if (!groupeCible || groupeCible === 'Tous') {
    return withoutExistingTag;
  }
  const tag = `[${groupeCible}]`;
  return withoutExistingTag ? `${tag} ${withoutExistingTag}` : tag;
}

/**
 * Rebuilds the contiguous B7:I table for 'Séances' after replacing one session's rows,
 * padding any freed trailing rows with empty strings so columns K+ are NEVER shifted or touched.
 */
export function buildUpdatedSessionsMatrix(
  allExistingSessions: readonly SessionLogRow[],
  targetSessionKey: string,
  replacementRows: Array<Array<string | number>>
): {
  matrix: Array<Array<string | number>>;
  endRow1Based: number;
} {
  let insertIndex = -1;
  const keptRows: Array<Array<string | number>> = [];

  for (const row of allExistingSessions) {
    if (sessionRowKey(row) === targetSessionKey) {
      if (insertIndex === -1) {
        insertIndex = keptRows.length;
      }
      continue;
    }
    keptRows.push([
      row.date,
      row.order,
      row.axis,
      row.exerciseName,
      row.durationMin,
      row.details,
      row.participants.join(', '),
      row.sessionId,
    ]);
  }

  if (insertIndex === -1) {
    insertIndex = keptRows.length;
  }

  const combined = [
    ...keptRows.slice(0, insertIndex),
    ...replacementRows,
    ...keptRows.slice(insertIndex),
  ];

  // Calculate highest existing 1-based row index so shrinking a session clears leftover cells ONLY in B:I
  const highestExistingRow = allExistingSessions.reduce(
    (max, r) => Math.max(max, r.rowIndex),
    6
  );
  const newEndRow = 6 + combined.length;
  const finalEndRow = Math.max(highestExistingRow, newEndRow);
  const totalRowCount = Math.max(0, finalEndRow - 6);

  const matrix = [...combined];
  while (matrix.length < totalRowCount) {
    matrix.push(['', '', '', '', '', '', '', '']);
  }

  return {
    matrix,
    endRow1Based: finalEndRow,
  };
}

/**
 * Computes exact +1 / -1 adjustments for 'Banque Exo'!H{row} when exercises in an archived session are modified.
 */
export function computeExerciseRowDeltas(
  oldRows: readonly SessionLogRow[],
  newExercises: readonly {
    exerciseId: string;
    exerciseRowIndex: number | null;
    exerciseName: string;
  }[],
  bankExercises: readonly Exercise[]
): Map<number, number> {
  const findRow = (
    name: string,
    id?: string,
    explicitRow?: number | null
  ): number | null => {
    if (explicitRow !== undefined && explicitRow !== null && explicitRow >= 6) {
      return explicitRow;
    }
    const lowerName = name.trim().toLowerCase();
    if (id) {
      const exact = bankExercises.find(
        (b) => b.id === id && b.name.trim().toLowerCase() === lowerName
      );
      if (exact) return exact.rowIndex;
    }
    const byName = bankExercises.find(
      (b) => b.name.trim().toLowerCase() === lowerName
    );
    if (byName) return byName.rowIndex;
    if (id) {
      const byId = bankExercises.find((b) => b.id === id);
      if (byId) return byId.rowIndex;
    }
    return null;
  };

  const oldSet = new Set<number>();
  for (const r of oldRows) {
    const rowIdx = findRow(r.exerciseName);
    if (rowIdx !== null) oldSet.add(rowIdx);
  }

  const newSet = new Set<number>();
  for (const e of newExercises) {
    const rowIdx = findRow(e.exerciseName, e.exerciseId, e.exerciseRowIndex);
    if (rowIdx !== null) newSet.add(rowIdx);
  }

  const deltas = new Map<number, number>();
  for (const rowIdx of oldSet) {
    if (!newSet.has(rowIdx)) {
      deltas.set(rowIdx, -1);
    }
  }
  for (const rowIdx of newSet) {
    if (!oldSet.has(rowIdx)) {
      deltas.set(rowIdx, 1);
    }
  }
  return deltas;
}

/**
 * Computes exact +1 / -1 adjustments for 'Profils joueurs'!H{row} when participants of an archived session are edited.
 */
export function computeParticipantDeltas(
  oldParticipantNames: readonly string[],
  newParticipantNames: readonly string[],
  players: readonly Player[]
): Map<number, number> {
  const normalize = (s: string) => s.trim().toLowerCase();
  const oldSet = new Set(oldParticipantNames.map(normalize).filter(Boolean));
  const newSet = new Set(newParticipantNames.map(normalize).filter(Boolean));

  const deltas = new Map<number, number>();
  for (const player of players) {
    if (player.rowIndex < 4) continue;
    const key = normalize(player.name);
    const wasIn = oldSet.has(key);
    const isIn = newSet.has(key);
    if (wasIn && !isIn) {
      deltas.set(player.rowIndex, -1);
    } else if (!wasIn && isIn) {
      deltas.set(player.rowIndex, 1);
    }
  }
  return deltas;
}

/**
 * Atomically updates an archived session in 'Séances'!B7:I{endRow} (NEVER touching columns K+)
 * and adjusts 'Banque Exo'!H and 'Profils joueurs'!H counters accordingly.
 */
export async function updateArchivedSessionInSheet(
  payload: ArchivedSessionUpdatePayload
): Promise<FullSheetSnapshot> {
  if (payload.exercises.length === 0) {
    throw new Error('Une séance doit contenir au moins un exercice.');
  }

  const snapshot = await fetchAllSheetData();
  const oldSessionRows = snapshot.sessions.filter(
    (r) => sessionRowKey(r) === payload.sessionKey
  );

  const oldParticipants = Array.from(
    new Set(oldSessionRows.flatMap((r) => r.participants))
  );
  const participantsLabel = payload.participants.join(', ');

  const replacementRows = payload.exercises.map((exo, idx) => [
    payload.date,
    exo.order > 0 ? exo.order : idx + 1,
    exo.axis,
    exo.exerciseName,
    exo.durationMin,
    formatArchivedExerciseDetails(exo.details, exo.groupeCible),
    participantsLabel,
    payload.sessionId,
  ]);

  const { matrix, endRow1Based } = buildUpdatedSessionsMatrix(
    snapshot.sessions,
    payload.sessionKey,
    replacementRows
  );

  if (endRow1Based > 500) {
    throw new Error('Plage Séances (B7:I500) pleine.');
  }

  const batchData: Array<{
    range: string;
    values: Array<Array<string | number>>;
  }> = [
    {
      range: `'${SHEET_NAMES.SESSIONS}'!B7:I${endRow1Based}`,
      values: matrix,
    },
  ];

  // Adjust Banque Exo!H (+1 for added exercises, -1 for removed exercises)
  const exoDeltas = computeExerciseRowDeltas(
    oldSessionRows,
    payload.exercises,
    snapshot.exerciseBank.exercises
  );
  for (const bankExo of snapshot.exerciseBank.exercises) {
    const delta = exoDeltas.get(bankExo.rowIndex);
    if (delta && bankExo.rowIndex >= 6) {
      batchData.push({
        range: `'${SHEET_NAMES.EXERCISES}'!H${bankExo.rowIndex}`,
        values: [[Math.max(0, bankExo.nbRealises + delta)]],
      });
    }
  }

  // Adjust Profils joueurs!H (+1 for added players, -1 for removed players)
  const playerDeltas = computeParticipantDeltas(
    oldParticipants,
    payload.participants,
    snapshot.players
  );
  for (const player of snapshot.players) {
    const delta = playerDeltas.get(player.rowIndex);
    if (delta && player.rowIndex >= 4) {
      batchData.push({
        range: `'${SHEET_NAMES.PLAYERS}'!H${player.rowIndex}`,
        values: [[Math.max(0, player.participations + delta)]],
      });
    }
  }

  await sheetsFetch('/values:batchUpdate', {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: batchData,
    }),
  });

  return fetchAllSheetData();
}

/**
 * Atomically deletes an archived session from 'Séances'!B7:I (NEVER shifting or touching col K+),
 * decrements 'Banque Exo'!H (-1) and 'Profils joueurs'!H (-1), and removes any linked saved synthesis.
 */
export async function deleteArchivedSessionInSheet(
  sessionKey: string
): Promise<FullSheetSnapshot> {
  const snapshot = await fetchAllSheetData();
  const oldSessionRows = snapshot.sessions.filter(
    (r) => sessionRowKey(r) === sessionKey
  );

  if (oldSessionRows.length === 0) {
    return snapshot;
  }

  const oldParticipants = Array.from(
    new Set(oldSessionRows.flatMap((r) => r.participants))
  );

  const { matrix, endRow1Based } = buildUpdatedSessionsMatrix(
    snapshot.sessions,
    sessionKey,
    []
  );

  const batchData: Array<{
    range: string;
    values: Array<Array<string | number>>;
  }> = [];

  if (endRow1Based >= 7 && matrix.length > 0) {
    batchData.push({
      range: `'${SHEET_NAMES.SESSIONS}'!B7:I${endRow1Based}`,
      values: matrix,
    });
  }

  // Decrement Banque Exo!H (-1) for each distinct exercise in the deleted session
  const exoDeltas = computeExerciseRowDeltas(
    oldSessionRows,
    [],
    snapshot.exerciseBank.exercises
  );
  for (const bankExo of snapshot.exerciseBank.exercises) {
    const delta = exoDeltas.get(bankExo.rowIndex);
    if (delta && bankExo.rowIndex >= 6) {
      batchData.push({
        range: `'${SHEET_NAMES.EXERCISES}'!H${bankExo.rowIndex}`,
        values: [[Math.max(0, bankExo.nbRealises + delta)]],
      });
    }
  }

  // Decrement Profils joueurs!H (-1) for each participant in the deleted session
  const playerDeltas = computeParticipantDeltas(
    oldParticipants,
    [],
    snapshot.players
  );
  for (const player of snapshot.players) {
    const delta = playerDeltas.get(player.rowIndex);
    if (delta && player.rowIndex >= 4) {
      batchData.push({
        range: `'${SHEET_NAMES.PLAYERS}'!H${player.rowIndex}`,
        values: [[Math.max(0, player.participations + delta)]],
      });
    }
  }

  // Also clear any linked saved synthesis row in 'Synthèses'!A{row}:D{row}
  const linkedSynthesis = snapshot.syntheses[sessionKey];
  if (linkedSynthesis?.rowIndex && linkedSynthesis.rowIndex >= 2) {
    batchData.push({
      range: `'${SHEET_NAMES.SYNTHESES}'!A${linkedSynthesis.rowIndex}:D${linkedSynthesis.rowIndex}`,
      values: [['', '', '', '']],
    });
  }

  if (batchData.length > 0) {
    await sheetsFetch('/values:batchUpdate', {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: batchData,
      }),
    });
  }

  return fetchAllSheetData();
}

/**
 * Reconciles 'Profils joueurs'!H{row} with the exact per-session participation count
 * computed directly from 'Séances'!B7:I500 so historical drift is eliminated in 1 atomic write.
 */
export async function reconcileParticipationsInSheet(): Promise<{
  updatedCount: number;
  snapshot: FullSheetSnapshot;
}> {
  const snapshot = await fetchAllSheetData();
  const grouped = groupArchivedSessions(snapshot.sessions);
  const audit = computePlayerAttendance(grouped, snapshot.players);

  if (audit.driftedPlayers.length === 0) {
    return { updatedCount: 0, snapshot };
  }

  const batchData = audit.driftedPlayers
    .filter((entry) => entry.player.rowIndex >= 4)
    .map((entry) => ({
      range: `'${SHEET_NAMES.PLAYERS}'!H${entry.player.rowIndex}`,
      values: [[entry.participations]],
    }));

  if (batchData.length > 0) {
    await sheetsFetch('/values:batchUpdate', {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: batchData,
      }),
    });
  }

  const refreshed = await fetchAllSheetData();
  return {
    updatedCount: batchData.length,
    snapshot: refreshed,
  };
}
