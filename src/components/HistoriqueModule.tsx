'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Flame,
  History,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { RubberBadge } from '@/components/ui/Badges';
import { SessionSynthesisModal } from '@/components/SessionSynthesisModal';
import { EditArchivedSessionModal } from '@/components/EditArchivedSessionModal';
import {
  extractGroupTag,
  type ArchivedSessionGroup,
} from '@/services/sessionSynthesis';
import {
  computePlayerAttendance,
  groupArchivedSessions,
} from '@/services/attendance';
import { computeExerciseUsageStats } from '@/services/exerciseStats';

export function HistoriqueModule() {
  const {
    sessions,
    players,
    exerciseBank,
    savedSyntheses,
    saveSessionSynthesis,
    updateArchivedSession,
    deleteArchivedSession,
    reconcileParticipations,
    isReadOnly,
  } = useApp();
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [synthesisSession, setSynthesisSession] =
    useState<ArchivedSessionGroup | null>(null);
  const [editingSession, setEditingSession] =
    useState<ArchivedSessionGroup | null>(null);
  const [deletingSession, setDeletingSession] =
    useState<ArchivedSessionGroup | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [reconciling, setReconciling] = useState(false);

  const handleReconcile = async () => {
    if (reconciling) return;
    setReconciling(true);
    try {
      await reconcileParticipations();
    } finally {
      setReconciling(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingSession || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await deleteArchivedSession(deletingSession.key);
      if (expandedKey === deletingSession.key) {
        setExpandedKey(null);
      }
      setDeletingSession(null);
    } finally {
      setDeletingBusy(false);
    }
  };

  const groupedSessions = useMemo<ArchivedSessionGroup[]>(
    () => groupArchivedSessions(sessions),
    [sessions]
  );

  // Exact per-player attendance computed directly from distinct archived sessions in 'Séances'
  const attendanceAudit = useMemo(
    () => computePlayerAttendance(groupedSessions, players),
    [groupedSessions, players]
  );

  // Top 5 most performed & 5 least performed exercises (excluding Axe 1 & Axe 2)
  const exerciseUsage = useMemo(
    () => computeExerciseUsageStats(groupedSessions, exerciseBank.exercises, 5),
    [groupedSessions, exerciseBank.exercises]
  );

  // Wall-clock training volume (deduplicates parallel Groupe A / Groupe B slots)
  const totalVolumeMinutes = useMemo(
    () => groupedSessions.reduce((sum, g) => sum + g.totalMinutes, 0),
    [groupedSessions]
  );

  const avgParticipants = attendanceAudit.avgParticipantsPerSession;

  // Volume distribution by Axis (deduplicating parallel A/B rows on the same axis+slot)
  const axisDistribution = useMemo(() => {
    const totals = new Map<string, number>();
    let axisSum = 0;

    for (const group of groupedSessions) {
      const seenAxisSlots = new Set<string>();
      for (const row of group.rows) {
        const axis = row.axis || 'Autre';
        const { groupTag } = extractGroupTag(row.details);
        const slotDedupKey = groupTag
          ? `${group.key}::${row.order}::${axis}`
          : `${group.key}::row-${row.rowIndex}`;
        if (seenAxisSlots.has(slotDedupKey)) continue;
        seenAxisSlots.add(slotDedupKey);

        totals.set(axis, (totals.get(axis) ?? 0) + row.durationMin);
        axisSum += row.durationMin;
      }
    }

    return Array.from(totals.entries())
      .map(([axis, minutes]) => ({
        axis,
        minutes,
        pct: axisSum > 0 ? Math.round((minutes / axisSum) * 100) : 0,
      }))
      .sort((a, b) => b.minutes - a.minutes);
  }, [groupedSessions]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white">Historique & Stats</h2>
        <p className="text-sm text-zinc-400">
          Suivi du volume par Axe d’entraînement, assiduité des joueurs et
          journal des séances archivées.
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-400">
            <History className="h-4 w-4 text-amber-400" />
            Séances archivées
          </div>
          <p className="mt-2 text-3xl font-black tabular-nums text-white">
            {groupedSessions.length}
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-400">
            <Clock className="h-4 w-4 text-emerald-400" />
            Volume cumulé
          </div>
          <p className="mt-2 text-3xl font-black tabular-nums text-white">
            {(totalVolumeMinutes / 60).toFixed(1)}h
          </p>
          <p className="text-xs tabular-nums text-zinc-500">
            {totalVolumeMinutes} min
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-400">
            <Users className="h-4 w-4 text-sky-400" />
            Présence moyenne
          </div>
          <p className="mt-2 text-3xl font-black tabular-nums text-white">
            {avgParticipants}
          </p>
          <p className="text-xs text-zinc-500">joueurs / séance</p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-400">
            <Flame className="h-4 w-4 text-fuchsia-400" />
            Exercices effectués
          </div>
          <p className="mt-2 text-3xl font-black tabular-nums text-white">
            {sessions.length}
          </p>
          <p className="text-xs text-zinc-500">toutes séances confondues</p>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Volume by Axis */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 lg:col-span-6">
          <h3 className="mb-4 flex items-center gap-2 text-base font-bold text-white">
            <BarChart3 className="h-5 w-5 text-amber-400" />
            Répartition du volume par Axe
          </h3>

          <div className="space-y-4">
            {axisDistribution.map((entry) => (
              <div key={entry.axis}>
                <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-semibold text-zinc-200">
                    {entry.axis}
                  </span>
                  <span className="shrink-0 font-bold tabular-nums text-amber-300">
                    {entry.minutes} min ({entry.pct}%)
                  </span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-zinc-950">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-500"
                    style={{ width: `${Math.max(4, entry.pct)}%` }}
                  />
                </div>
              </div>
            ))}

            {axisDistribution.length === 0 && (
              <p className="py-8 text-center text-sm text-zinc-500">
                Archivez votre première séance pour visualiser la répartition
                par Axe.
              </p>
            )}
          </div>
        </section>

        {/* Attendance Leaderboard (computed directly from archived sessions in 'Séances') */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 lg:col-span-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <Trophy className="h-5 w-5 text-amber-400" />
              Classement d’assiduité
            </h3>
            {attendanceAudit.totalSessions > 0 && (
              <span className="text-xs text-zinc-400">
                Calculé sur {attendanceAudit.totalSessions} séance
                {attendanceAudit.totalSessions > 1 ? 's' : ''}
              </span>
            )}
          </div>

          {!isReadOnly && attendanceAudit.driftedPlayers.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
              <span>
                Écart détecté avec{' '}
                <code className="text-amber-100">Profils joueurs!H</code> pour{' '}
                <strong>{attendanceAudit.driftedPlayers.length}</strong>{' '}
                joueur(s).
              </span>
              <button
                type="button"
                disabled={reconciling}
                onClick={() => void handleReconcile()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${reconciling ? 'animate-spin' : ''}`}
                />
                {reconciling ? 'Sync...' : 'Aligner Sheets'}
              </button>
            </div>
          )}

          <div className="space-y-2.5">
            {attendanceAudit.entries.map((entry, idx) => {
              const { player, participations, attendancePct, hasDrift, sheetParticipations } =
                entry;
              const barPct =
                participations > 0
                  ? Math.round(
                      (participations / attendanceAudit.maxParticipations) * 100
                    )
                  : 0;
              return (
                <div
                  key={`${player.id}-${player.rowIndex}`}
                  className="rounded-xl border border-zinc-800/80 bg-zinc-950 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-black tabular-nums ${
                          idx === 0 && participations > 0
                            ? 'bg-amber-400 text-zinc-950'
                            : idx === 1 && participations > 0
                              ? 'bg-zinc-300 text-zinc-950'
                              : idx === 2 && participations > 0
                                ? 'bg-amber-700 text-white'
                                : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="truncate text-sm font-bold text-white">
                        {player.name}
                      </span>
                      <span className="hidden text-xs tabular-nums text-zinc-500 sm:inline">
                        {player.pointsFftt} pts
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <div className="hidden gap-1 sm:flex">
                        <RubberBadge side="CD" rubber={player.forehandRubber} />
                        <RubberBadge side="RV" rubber={player.backhandRubber} />
                      </div>
                      <span
                        className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold tabular-nums text-emerald-300"
                        title={
                          hasDrift
                            ? `Séances réelles : ${participations} (Profils joueurs!H indique ${sheetParticipations})`
                            : `${participations} séance(s) sur ${attendanceAudit.totalSessions}`
                        }
                      >
                        {participations}×
                        {attendanceAudit.totalSessions > 0 && (
                          <span className="ml-1 font-normal text-emerald-300/75">
                            ({attendancePct}%)
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {attendanceAudit.unmatchedParticipants.length > 0 && (
            <div className="mt-3 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-[11px] text-zinc-400">
              <span className="font-semibold text-zinc-300">
                Participants hors fiche profil :
              </span>{' '}
              {attendanceAudit.unmatchedParticipants
                .map((u) => `${u.name} (${u.count}×)`)
                .join(', ')}
            </div>
          )}
        </section>
      </div>

      {/* Top 5 Most & Least Performed Exercises (excluding Axe 1 & Axe 2) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Top 5 Most Performed */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 lg:col-span-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <TrendingUp className="h-5 w-5 text-amber-400" />
              Top 5 — Plus effectués
            </h3>
            <span className="rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-400">
              Hors Axe 1 &amp; 2
            </span>
          </div>

          <div className="space-y-2.5">
            {exerciseUsage.mostDone.map((item, idx) => {
              const barPct = Math.max(
                8,
                Math.round((item.count / exerciseUsage.maxCount) * 100)
              );
              return (
                <div
                  key={`most-${item.key}`}
                  className="rounded-xl border border-zinc-800/80 bg-zinc-950 p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span
                        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-black tabular-nums ${
                          idx === 0
                            ? 'bg-amber-400 text-zinc-950'
                            : idx === 1
                              ? 'bg-zinc-300 text-zinc-950'
                              : idx === 2
                                ? 'bg-amber-700 text-white'
                                : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-white">
                          {item.name}
                        </p>
                        <p className="truncate text-[11px] text-zinc-400">
                          {item.axis}
                          {item.totalMinutes > 0 && ` • ${item.totalMinutes} min`}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold tabular-nums text-amber-300">
                      {item.count}×
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-300"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}

            {exerciseUsage.mostDone.length === 0 && (
              <p className="py-8 text-center text-sm text-zinc-500">
                Aucun exercice hors Axe 1 &amp; 2 encore archivé.
              </p>
            )}
          </div>
        </section>

        {/* Top 5 Least Performed */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 lg:col-span-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <TrendingDown className="h-5 w-5 text-sky-400" />
              Top 5 — Moins effectués
            </h3>
            <span className="rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-400">
              Hors Axe 1 &amp; 2
            </span>
          </div>

          <div className="space-y-2.5">
            {exerciseUsage.leastDone.map((item, idx) => (
              <div
                key={`least-${item.key}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-950 p-3"
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-sky-500/15 text-xs font-black tabular-nums text-sky-300">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">
                      {item.name}
                    </p>
                    <p className="truncate text-[11px] text-zinc-400">
                      {item.axis}
                      {item.lastDate && ` • dernier : ${item.lastDate}`}
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                    item.count === 0
                      ? 'bg-sky-500/15 text-sky-300'
                      : 'bg-zinc-800 text-zinc-300'
                  }`}
                >
                  {item.count === 0 ? 'Jamais (0×)' : `${item.count}×`}
                </span>
              </div>
            ))}

            {exerciseUsage.leastDone.length === 0 && (
              <p className="py-8 text-center text-sm text-zinc-500">
                Aucun exercice hors Axe 1 &amp; 2 dans la banque.
              </p>
            )}
          </div>

          {exerciseUsage.neverDoneCount > 5 && (
            <p className="mt-3 text-[11px] text-zinc-400">
              {exerciseUsage.neverDoneCount} exercices hors Axe 1 &amp; 2 n’ont
              pas encore été effectués (sélection variée par axe).
            </p>
          )}
        </section>
      </div>

      {/* Past Sessions Log */}
      <section className="space-y-3">
        <h3 className="text-base font-bold text-white">
          Journal des séances passées
        </h3>

        {groupedSessions.map((group) => {
          const isOpen = expandedKey === group.key;
          return (
            <div
              key={group.key}
              className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60"
            >
              <div className="flex items-center justify-between gap-2 p-4 hover:bg-zinc-900">
                <button
                  type="button"
                  onClick={() => setExpandedKey(isOpen ? null : group.key)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold text-white">
                      <Calendar className="h-4 w-4 text-amber-400" />
                      {group.date}
                    </span>
                    <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold tabular-nums text-amber-300">
                      {group.totalMinutes} min
                    </span>
                    <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs tabular-nums text-zinc-300">
                      {group.rows.length} exo{group.rows.length > 1 ? 's' : ''}
                    </span>
                    {group.sessionId && (
                      <span className="hidden font-mono text-[11px] text-zinc-500 sm:inline">
                        {group.sessionId}
                      </span>
                    )}
                  </div>

                  {group.participants.length > 0 && (
                    <p className="mt-1.5 truncate text-xs text-zinc-400">
                      Présents ({group.participants.length}) :{' '}
                      {group.participants.join(', ')}
                    </p>
                  )}
                </button>

                <div className="flex shrink-0 items-center gap-1.5">
                  {!isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditingSession(group)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-bold text-zinc-200 transition hover:border-amber-400 hover:text-amber-300 active:scale-95"
                        title="Corriger les exercices, durées ou participants de cette séance"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Modifier</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingSession(group)}
                        className="flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-400 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 active:scale-95"
                        title="Supprimer cette séance"
                        aria-label={`Supprimer la séance du ${group.date}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setSynthesisSession(group)}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition active:scale-95 ${
                      savedSyntheses[group.key]
                        ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                        : 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                    }`}
                    title={
                      savedSyntheses[group.key]
                        ? 'Consulter ou modifier la synthèse sauvegardée'
                        : 'Générer une synthèse prête à copier-coller pour les participants'
                    }
                  >
                    {savedSyntheses[group.key] ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    Synthèse
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandedKey(isOpen ? null : group.key)}
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white"
                    aria-label={isOpen ? 'Replier' : 'Déplier'}
                  >
                    {isOpen ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {isOpen && (
                <div className="space-y-2 border-t border-zinc-800 bg-zinc-950/70 p-4">
                  {group.rows.map((row, i) => (
                    <div
                      key={`${row.rowIndex}-${i}`}
                      className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-semibold text-amber-400">
                          #{row.order} • {row.axis}
                        </p>
                        <p className="text-sm font-bold text-white">
                          {row.exerciseName}
                        </p>
                        {row.details && (
                          <p className="mt-0.5 text-xs text-zinc-400">
                            {row.details}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 rounded-lg bg-zinc-950 px-2.5 py-1 text-xs font-bold tabular-nums text-zinc-200">
                        {row.durationMin} min
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {groupedSessions.length === 0 && (
          <div className="rounded-2xl border border-dashed border-zinc-800 py-10 text-center text-sm text-zinc-500">
            Aucune séance enregistrée pour le moment.
          </div>
        )}
      </section>

      {synthesisSession && (
        <SessionSynthesisModal
          session={synthesisSession}
          exercisesBank={exerciseBank.exercises}
          savedSynthesis={savedSyntheses[synthesisSession.key]}
          recentSavedSyntheses={Object.entries(savedSyntheses)
            .filter(
              ([key, item]) =>
                key !== synthesisSession.key && item.text.trim().length > 0
            )
            .sort(([, a], [, b]) =>
              (b.updatedAt || b.date).localeCompare(a.updatedAt || a.date)
            )
            .slice(0, 3)
            .map(([, item]) => item.text)}
          isReadOnly={isReadOnly}
          onSave={(text) =>
            saveSessionSynthesis(
              synthesisSession.key,
              synthesisSession.date,
              text
            )
          }
          onClose={() => setSynthesisSession(null)}
        />
      )}

      {editingSession && !isReadOnly && (
        <EditArchivedSessionModal
          session={editingSession}
          exercisesBank={exerciseBank.exercises}
          players={players}
          onSave={updateArchivedSession}
          onClose={() => setEditingSession(null)}
        />
      )}

      {deletingSession && !isReadOnly && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl border border-red-500/35 bg-zinc-950 p-5 shadow-2xl sm:rounded-3xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-500/15 text-red-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  Supprimer la séance du {deletingSession.date} ?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  {deletingSession.rows.length} exercice
                  {deletingSession.rows.length > 1 ? 's' : ''} (
                  {deletingSession.totalMinutes} min) et{' '}
                  {deletingSession.participants.length} participant
                  {deletingSession.participants.length > 1 ? 's' : ''}.
                </p>
              </div>
            </div>

            <p className="mt-3.5 rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 text-xs leading-relaxed text-zinc-300">
              Cette action effacera les lignes dans{' '}
              <code className="text-zinc-100">&apos;Séances&apos;!B:I</code>{' '}
              (colonnes latérales K+ intactes) et décrémentera automatiquement{' '}
              <code className="text-amber-300">Nb réalisés (-1)</code> ainsi que{' '}
              <code className="text-amber-300">Participations (-1)</code>.
            </p>

            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeletingSession(null)}
                className="min-h-[46px] flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {deletingBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Suppression...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4" />
                    Supprimer
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
