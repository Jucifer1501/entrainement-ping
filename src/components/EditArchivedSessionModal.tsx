'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  Clock,
  Edit3,
  Layers,
  Loader2,
  Plus,
  Save,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  extractGroupTag,
  type ArchivedSessionGroup,
} from '@/services/sessionSynthesis';
import type {
  ArchivedSessionEditExercise,
  ArchivedSessionUpdatePayload,
  Exercise,
  GroupeCible,
  Player,
} from '@/types';

const GROUPE_OPTIONS: GroupeCible[] = [
  'Tous',
  'Groupe A (Confirmés)',
  'Groupe B (Débutants)',
];

interface EditableRow extends ArchivedSessionEditExercise {
  localKey: string;
}

interface EditArchivedSessionModalProps {
  session: ArchivedSessionGroup;
  exercisesBank: readonly Exercise[];
  players: readonly Player[];
  onSave: (payload: ArchivedSessionUpdatePayload) => Promise<void>;
  onClose: () => void;
}

export function EditArchivedSessionModal({
  session,
  exercisesBank,
  players,
  onSave,
  onClose,
}: EditArchivedSessionModalProps) {
  const [date, setDate] = useState(session.date);
  const [participants, setParticipants] = useState<string[]>(
    session.participants
  );
  const [rows, setRows] = useState<EditableRow[]>(() =>
    session.rows.map((row, idx) => {
      const { groupTag, cleanDetails } = extractGroupTag(row.details);
      const matched = exercisesBank.find(
        (b) => b.name.trim().toLowerCase() === row.exerciseName.trim().toLowerCase()
      );
      const groupeCible: GroupeCible =
        groupTag === 'Groupe A (Confirmés)' || groupTag === 'Groupe B (Débutants)'
          ? groupTag
          : 'Tous';

      return {
        localKey: `edit-${row.rowIndex}-${idx}`,
        exerciseId: matched?.id ?? '',
        exerciseRowIndex: matched?.rowIndex ?? null,
        axis: row.axis,
        exerciseName: row.exerciseName,
        durationMin: row.durationMin || 15,
        details: cleanDetails,
        groupeCible,
        order: row.order > 0 ? row.order : idx + 1,
      };
    })
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Merge known club players + any legacy participant names present on the session
  const allParticipantOptions = useMemo(() => {
    const names = new Set<string>(players.map((p) => p.name));
    participants.forEach((n) => names.add(n));
    return Array.from(names);
  }, [players, participants]);

  const toggleParticipant = (name: string) => {
    setParticipants((prev) =>
      prev.includes(name) ? prev.filter((p) => p !== name) : [...prev, name]
    );
  };

  const handleSelectExerciseFromBank = (
    localKey: string,
    encodedVal: string
  ) => {
    const picked = exercisesBank.find(
      (e) => `${e.id}::${e.rowIndex}` === encodedVal
    );
    if (!picked) return;
    setRows((prev) =>
      prev.map((r) =>
        r.localKey === localKey
          ? {
              ...r,
              exerciseId: picked.id,
              exerciseRowIndex: picked.rowIndex,
              axis: picked.axis,
              exerciseName: picked.name,
              details: r.details || picked.technicalFocus || '',
            }
          : r
      )
    );
  };

  const updateRow = (localKey: string, patch: Partial<EditableRow>) => {
    setRows((prev) =>
      prev.map((r) => (r.localKey === localKey ? { ...r, ...patch } : r))
    );
  };

  const moveRow = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= rows.length) return;
    setRows((prev) => {
      const copy = [...prev];
      const current = copy[idx];
      const swapped = copy[target];
      if (!current || !swapped) return prev;
      copy[idx] = swapped;
      copy[target] = current;
      return copy.map((r, i) => ({ ...r, order: i + 1 }));
    });
  };

  const removeRow = (localKey: string) => {
    setRows((prev) =>
      prev
        .filter((r) => r.localKey !== localKey)
        .map((r, i) => ({ ...r, order: i + 1 }))
    );
  };

  const addNewExerciseRow = () => {
    const first = exercisesBank[0];
    setRows((prev) => [
      ...prev,
      {
        localKey: `edit-new-${Date.now()}`,
        exerciseId: first?.id ?? '',
        exerciseRowIndex: first?.rowIndex ?? null,
        axis: first?.axis ?? 'AXE 1 : Régularité & Déplacements',
        exerciseName: first?.name ?? 'Nouvel exercice',
        durationMin: 15,
        details: first?.technicalFocus ?? '',
        groupeCible: 'Tous',
        order: prev.length + 1,
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rows.length === 0) {
      setError('Ajoutez au moins un exercice avant d’enregistrer.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({
        sessionKey: session.key,
        sessionId: session.sessionId,
        date,
        participants,
        exercises: rows.map((r, idx) => ({
          exerciseId: r.exerciseId,
          exerciseRowIndex: r.exerciseRowIndex,
          axis: r.axis,
          exerciseName: r.exerciseName,
          durationMin: Math.max(1, r.durationMin),
          details: r.details,
          groupeCible: r.groupeCible,
          order: r.groupeCible === 'Tous' ? idx + 1 : r.order,
        })),
      });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible d’enregistrer les modifications.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-zinc-800 bg-zinc-950 shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
              <Edit3 className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white sm:text-lg">
                Corriger la séance archivée
              </h3>
              <p className="text-xs text-zinc-400">
                {session.sessionId || session.date} • {rows.length} exercice
                {rows.length > 1 ? 's' : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            aria-label="Fermer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Date */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3.5">
            <label
              htmlFor="edit-session-date"
              className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-zinc-400"
            >
              <Calendar className="h-4 w-4 text-amber-400" />
              Date de la séance
            </label>
            <input
              id="edit-session-date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm font-semibold text-white outline-none focus:border-amber-500"
            />
          </div>

          {/* Exercises list */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-white">
                Exercices effectués
              </h4>
              <button
                type="button"
                onClick={addNewExerciseRow}
                className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/25"
              >
                <Plus className="h-3.5 w-3.5" />
                Ajouter un exercice
              </button>
            </div>

            {rows.map((row, idx) => {
              const matchedInBank = exercisesBank.find(
                (e) =>
                  (row.exerciseRowIndex !== null &&
                    e.rowIndex === row.exerciseRowIndex) ||
                  e.name.trim().toLowerCase() ===
                    row.exerciseName.trim().toLowerCase()
              );

              return (
                <div
                  key={row.localKey}
                  className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-amber-500/20 text-xs font-bold tabular-nums text-amber-300">
                        {idx + 1}
                      </span>
                      <span className="truncate text-xs font-semibold text-amber-400">
                        {row.axis}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveRow(idx, -1)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-300 hover:text-white disabled:opacity-30"
                        aria-label="Monter"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === rows.length - 1}
                        onClick={() => moveRow(idx, 1)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-300 hover:text-white disabled:opacity-30"
                        aria-label="Descendre"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={rows.length <= 1}
                        onClick={() => removeRow(row.localKey)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-red-500/40 hover:text-red-400 disabled:opacity-30"
                        aria-label="Supprimer l'exercice"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Exercise picker from Banque Exo */}
                  <select
                    value={
                      matchedInBank
                        ? `${matchedInBank.id}::${matchedInBank.rowIndex}`
                        : ''
                    }
                    onChange={(e) =>
                      handleSelectExerciseFromBank(row.localKey, e.target.value)
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-500"
                  >
                    {!matchedInBank && (
                      <option value="">
                        {row.exerciseName} (personnalisé)
                      </option>
                    )}
                    {exercisesBank.map((exo) => (
                      <option
                        key={`${exo.id}-${exo.rowIndex}`}
                        value={`${exo.id}::${exo.rowIndex}`}
                      >
                        {exo.name} — {exo.axis}
                      </option>
                    ))}
                  </select>

                  {/* Duration + Group + Details */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-1">
                      <Clock className="ml-1 h-3.5 w-3.5 text-amber-400" />
                      <button
                        type="button"
                        onClick={() =>
                          updateRow(row.localKey, {
                            durationMin: Math.max(5, row.durationMin - 5),
                          })
                        }
                        className="h-6 w-6 rounded bg-zinc-800 text-[11px] font-bold text-white"
                      >
                        -5
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={180}
                        value={row.durationMin}
                        onChange={(e) =>
                          updateRow(row.localKey, {
                            durationMin: Math.max(
                              1,
                              Number.parseInt(e.target.value, 10) || 1
                            ),
                          })
                        }
                        className="w-10 bg-transparent text-center text-xs font-bold tabular-nums text-white outline-none"
                      />
                      <span className="pr-1 text-[11px] text-zinc-400">
                        min
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updateRow(row.localKey, {
                            durationMin: Math.min(180, row.durationMin + 5),
                          })
                        }
                        className="h-6 w-6 rounded bg-zinc-800 text-[11px] font-bold text-white"
                      >
                        +5
                      </button>
                    </div>

                    <select
                      value={row.groupeCible}
                      onChange={(e) =>
                        updateRow(row.localKey, {
                          groupeCible: e.target.value as GroupeCible,
                        })
                      }
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs font-semibold text-zinc-200 outline-none focus:border-amber-500"
                    >
                      {GROUPE_OPTIONS.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      value={row.details}
                      onChange={(e) =>
                        updateRow(row.localKey, { details: e.target.value })
                      }
                      placeholder="Détails / consignes..."
                      className="min-w-[160px] flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-amber-500"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Participants */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
            <h4 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-zinc-300">
              <Users className="h-4 w-4 text-amber-400" />
              Participants ({participants.length})
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {allParticipantOptions.map((name) => {
                const active = participants.includes(name);
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => toggleParticipant(name)}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white'
                    }`}
                  >
                    <span
                      className={`flex h-3.5 w-3.5 items-center justify-center rounded ${
                        active
                          ? 'bg-amber-400 text-zinc-950'
                          : 'border border-zinc-700'
                      }`}
                    >
                      {active && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </span>
                    {name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Atomic safety note */}
          <div className="flex items-start gap-2 rounded-xl border border-zinc-800 bg-zinc-900/40 px-3.5 py-2.5 text-xs text-zinc-400">
            <Layers className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Met à jour uniquement{' '}
              <code className="text-zinc-200">&apos;Séances&apos;!B:I</code>{' '}
              (colonnes latérales K+ préservées) et ajuste automatiquement les
              compteurs <code className="text-emerald-300">Nb réalisés</code> et{' '}
              <code className="text-emerald-300">Participations</code>.
            </span>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center gap-2.5 border-t border-zinc-800 bg-zinc-950 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] rounded-xl border border-zinc-800 bg-zinc-900 px-5 py-3 text-sm font-semibold text-zinc-300 hover:bg-zinc-800"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={saving || rows.length === 0}
            className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-black text-zinc-950 shadow-lg shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-40"
          >
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Enregistrement...
              </>
            ) : (
              <>
                <Save className="h-4 w-4" />
                Enregistrer les corrections
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
