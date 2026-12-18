import type { Player, SessionLogRow } from '@/types';
import {
  computeWallClockMinutes,
  type ArchivedSessionGroup,
} from '@/services/sessionSynthesis';

/**
 * Normalizes a player name for reliable matching across Google Sheets tabs:
 * trims, collapses repeated whitespace, lowercases, and strips diacritics (é -> e).
 */
export function normalizePersonName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Parses a raw Participants cell from 'Séances'!H into a clean deduplicated list of names.
 * Supports comma, semicolon, newline, pipe, bullet, and slash separators.
 */
export function parseParticipantList(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const tokens = trimmed
    .split(/[,;\n|•/]+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const token of tokens) {
    const key = normalizePersonName(token);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(token);
  }
  return unique;
}

/**
 * Groups flat SessionLogRow[] rows from 'Séances'!B7:I500 into distinct archived sessions,
 * deduplicating participants case-insensitively per session and computing wall-clock duration.
 */
export function groupArchivedSessions(
  sessions: readonly SessionLogRow[]
): ArchivedSessionGroup[] {
  const map = new Map<
    string,
    {
      group: ArchivedSessionGroup;
      seenParticipantKeys: Set<string>;
    }
  >();

  for (const row of sessions) {
    const key = row.sessionId.trim() || `DATE-${row.date}`;
    const existing = map.get(key);
    if (!existing) {
      const seenParticipantKeys = new Set<string>();
      const participants: string[] = [];
      for (const p of row.participants) {
        const clean = p.replace(/\s+/g, ' ').trim();
        const norm = normalizePersonName(clean);
        if (!norm || seenParticipantKeys.has(norm)) continue;
        seenParticipantKeys.add(norm);
        participants.push(clean);
      }

      map.set(key, {
        group: {
          key,
          sessionId: row.sessionId.trim(),
          date: row.date,
          totalMinutes: row.durationMin,
          participants,
          rows: [row],
        },
        seenParticipantKeys,
      });
    } else {
      existing.group.rows.push(row);
      for (const p of row.participants) {
        const clean = p.replace(/\s+/g, ' ').trim();
        const norm = normalizePersonName(clean);
        if (!norm || existing.seenParticipantKeys.has(norm)) continue;
        existing.seenParticipantKeys.add(norm);
        existing.group.participants.push(clean);
      }
    }
  }

  return Array.from(map.values())
    .map(({ group }) => ({
      ...group,
      totalMinutes: computeWallClockMinutes(group.rows),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

export interface PlayerAttendanceEntry {
  player: Player;
  /** Exact count of distinct archived sessions attended (source of truth: 'Séances') */
  participations: number;
  /** Value currently stored in 'Profils joueurs'!H */
  sheetParticipations: number;
  /** True when 'Profils joueurs'!H differs from the exact count in 'Séances' */
  hasDrift: boolean;
  /** Percentage of total archived sessions attended (0..100) */
  attendancePct: number;
}

export interface AttendanceAuditResult {
  totalSessions: number;
  avgParticipantsPerSession: number;
  entries: PlayerAttendanceEntry[];
  countsByPlayerId: Map<string, number>;
  driftedPlayers: PlayerAttendanceEntry[];
  unmatchedParticipants: Array<{ name: string; count: number }>;
  maxParticipations: number;
}

/**
 * Computes exact per-player attendance directly from distinct archived sessions in 'Séances'.
 * Guarantees at most 1 participation per player per archived session, matches names
 * case/accent-insensitively (plus unambiguous unique first-name match), and detects any
 * drift compared to 'Profils joueurs'!H.
 */
export function computePlayerAttendance(
  groupedSessions: readonly ArchivedSessionGroup[],
  players: readonly Player[]
): AttendanceAuditResult {
  const totalSessions = groupedSessions.length;

  // Build exact normalized name lookup + unambiguous first-name lookup
  const exactLookup = new Map<string, Player>();
  const firstNameBuckets = new Map<string, Player[]>();

  for (const player of players) {
    const normFull = normalizePersonName(player.name);
    if (normFull && !exactLookup.has(normFull)) {
      exactLookup.set(normFull, player);
    }
    const firstToken = normFull.split(' ')[0] ?? '';
    if (firstToken) {
      const bucket = firstNameBuckets.get(firstToken) ?? [];
      bucket.push(player);
      firstNameBuckets.set(firstToken, bucket);
    }
  }

  const resolvePlayer = (rawName: string): Player | null => {
    const norm = normalizePersonName(rawName);
    if (!norm) return null;

    const exact = exactLookup.get(norm);
    if (exact) return exact;

    // Fallback: unambiguous unique first-name match (e.g. "Thomas" -> "Thomas R." if only one Thomas exists)
    const bucket = firstNameBuckets.get(norm);
    if (bucket && bucket.length === 1) {
      return bucket[0]!;
    }

    // Fallback: participant has full name "Thomas R." while profile only says "Thomas" (unique)
    const firstToken = norm.split(' ')[0] ?? '';
    if (firstToken && firstToken !== norm) {
      const exactFirst = exactLookup.get(firstToken);
      if (exactFirst) return exactFirst;
    }

    return null;
  };

  const countsByPlayerId = new Map<string, number>();
  for (const p of players) {
    countsByPlayerId.set(p.id, 0);
  }

  const unmatchedMap = new Map<string, { name: string; count: number }>();
  let totalUniqueAttendeesAcrossSessions = 0;

  for (const session of groupedSessions) {
    // Track player IDs already credited for THIS session so a player is NEVER counted twice in one session
    const creditedInSession = new Set<string>();
    const unmatchedInSession = new Set<string>();

    for (const rawParticipant of session.participants) {
      const matched = resolvePlayer(rawParticipant);
      if (matched) {
        if (!creditedInSession.has(matched.id)) {
          creditedInSession.add(matched.id);
          countsByPlayerId.set(
            matched.id,
            (countsByPlayerId.get(matched.id) ?? 0) + 1
          );
        }
      } else {
        const norm = normalizePersonName(rawParticipant);
        if (norm && !unmatchedInSession.has(norm)) {
          unmatchedInSession.add(norm);
          const prev = unmatchedMap.get(norm);
          if (prev) {
            prev.count += 1;
          } else {
            unmatchedMap.set(norm, { name: rawParticipant.trim(), count: 1 });
          }
        }
      }
    }

    totalUniqueAttendeesAcrossSessions +=
      creditedInSession.size + unmatchedInSession.size;
  }

  const avgParticipantsPerSession =
    totalSessions > 0
      ? Math.round((totalUniqueAttendeesAcrossSessions / totalSessions) * 10) /
        10
      : 0;

  const entries: PlayerAttendanceEntry[] = players
    .map((player) => {
      const participations =
        totalSessions > 0
          ? (countsByPlayerId.get(player.id) ?? 0)
          : player.participations;
      const hasDrift =
        totalSessions > 0 && participations !== player.participations;
      const attendancePct =
        totalSessions > 0
          ? Math.round((participations / totalSessions) * 100)
          : 0;
      return {
        player,
        participations,
        sheetParticipations: player.participations,
        hasDrift,
        attendancePct,
      };
    })
    .sort(
      (a, b) =>
        b.participations - a.participations ||
        b.player.pointsFftt - a.player.pointsFftt
    );

  const driftedPlayers = entries.filter((e) => e.hasDrift);
  const maxParticipations = Math.max(
    1,
    ...entries.map((e) => e.participations)
  );
  const unmatchedParticipants = Array.from(unmatchedMap.values()).sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fr')
  );

  return {
    totalSessions,
    avgParticipantsPerSession,
    entries,
    countsByPlayerId,
    driftedPlayers,
    unmatchedParticipants,
    maxParticipations,
  };
}
