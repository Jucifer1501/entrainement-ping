'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FileText,
  Info,
  Loader2,
  MessageSquare,
  RotateCcw,
  Save,
  Share2,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  countSentences,
  extractGroupTag,
  generateSessionSynthesis,
  type ArchivedSessionGroup,
  type SynthesisFormat,
} from '@/services/sessionSynthesis';
import type { SynthesisExerciseDetail } from '@/lib/geminiSynthesis';
import type { Exercise, SavedSynthesis } from '@/types';

interface SessionSynthesisModalProps {
  session: ArchivedSessionGroup;
  exercisesBank: readonly Exercise[];
  savedSynthesis?: SavedSynthesis;
  recentSavedSyntheses?: readonly string[];
  isReadOnly?: boolean;
  onSave?: (text: string) => Promise<void>;
  onClose: () => void;
}

type GenerationSource = 'saved' | 'gemini' | 'local';

interface ApiSynthesisResponse {
  text?: string;
  sentenceCount?: number;
  model?: string;
  usedExamplesCount?: number;
  error?: string;
  code?: string;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for iOS / non-secure contexts
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function SessionSynthesisModal({
  session,
  exercisesBank,
  savedSynthesis,
  recentSavedSyntheses = [],
  isReadOnly = false,
  onSave,
  onClose,
}: SessionSynthesisModalProps) {
  const [format, setFormat] = useState<SynthesisFormat>('whatsapp');
  const [coachNote, setCoachNote] = useState('');
  const [editedText, setEditedText] = useState(savedSynthesis?.text ?? '');
  const [isCustomEdited, setIsCustomEdited] = useState(
    Boolean(savedSynthesis?.text)
  );
  const [source, setSource] = useState<GenerationSource>(
    savedSynthesis?.text ? 'saved' : 'local'
  );
  const [generatingAi, setGeneratingAi] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [aiModel, setAiModel] = useState<string | null>(null);
  const [aiExamplesCount, setAiExamplesCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const autoTriggeredRef = useRef(false);

  const localGenerated = useMemo(
    () =>
      generateSessionSynthesis({
        session,
        exercisesBank,
        format,
        coachNote,
      }),
    [session, exercisesBank, format, coachNote]
  );

  // Enrich each session exercise with its Banque Exo technicalFocus & description for Gemini
  const enrichedExercises = useMemo<SynthesisExerciseDetail[]>(() => {
    const bankByName = new Map<string, Exercise>();
    for (const exo of exercisesBank) {
      bankByName.set(exo.name.trim().toLowerCase(), exo);
    }
    return session.rows.map((row) => {
      const { groupTag, cleanDetails } = extractGroupTag(row.details);
      const bankMatch = bankByName.get(row.exerciseName.trim().toLowerCase());
      return {
        order: row.order,
        axis: row.axis,
        exerciseName: row.exerciseName,
        durationMin: row.durationMin,
        details: cleanDetails || undefined,
        groupTag,
        technicalFocus: bankMatch?.technicalFocus || undefined,
        description: bankMatch?.description || undefined,
        picotCompatibility: bankMatch?.picotCompatibility || undefined,
        niveauCible: bankMatch?.niveauCible || undefined,
      };
    });
  }, [session.rows, exercisesBank]);

  const generateWithGemini = useCallback(
    async (override?: { format?: SynthesisFormat; coachNote?: string }) => {
      const targetFormat = override?.format ?? format;
      const targetNote = override?.coachNote ?? coachNote;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const fallback = generateSessionSynthesis({
          session,
          exercisesBank,
          format: targetFormat,
          coachNote: targetNote,
        });
        setEditedText(fallback.text);
        setSource('local');
        setIsCustomEdited(false);
        setAiNotice(
          'Hors-ligne : synthèse générée localement (la génération IA Gemini reprendra dès le retour du réseau).'
        );
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setGeneratingAi(true);
      setAiNotice(null);

      try {
        const res = await fetch('/api/synthesis/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: session.date,
            wallClockMinutes: localGenerated.wallClockMinutes,
            participantsCount: session.participants.length,
            format: targetFormat,
            coachNote: targetNote,
            exercises: enrichedExercises,
            recentSavedSyntheses: recentSavedSyntheses.slice(0, 3),
          }),
          signal: controller.signal,
        });

        const data = (await res
          .json()
          .catch(() => ({}))) as ApiSynthesisResponse;

        if (!res.ok || !data.text) {
          const fallback = generateSessionSynthesis({
            session,
            exercisesBank,
            format: targetFormat,
            coachNote: targetNote,
          });
          setEditedText(fallback.text);
          setSource('local');
          setIsCustomEdited(false);

          if (data.code === 'MISSING_API_KEY') {
            setAiNotice(
              'Synthèse locale utilisée : ajoutez votre clé GEMINI_API_KEY (Google AI Studio) sur Vercel pour activer la rédaction IA personnalisée.'
            );
          } else {
            setAiNotice(
              `Synthèse locale utilisée (Gemini indisponible : ${data.error || `HTTP ${res.status}`}).`
            );
          }
          return;
        }

        setEditedText(data.text);
        setSource('gemini');
        setAiModel(data.model ?? 'gemini');
        setAiExamplesCount(data.usedExamplesCount ?? 0);
        setIsCustomEdited(false);
        setAiNotice(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        const fallback = generateSessionSynthesis({
          session,
          exercisesBank,
          format: targetFormat,
          coachNote: targetNote,
        });
        setEditedText(fallback.text);
        setSource('local');
        setIsCustomEdited(false);
        setAiNotice(
          'Synthèse locale utilisée (connexion au service Gemini impossible pour le moment).'
        );
      } finally {
        if (abortRef.current === controller) {
          setGeneratingAi(false);
        }
      }
    },
    [
      format,
      coachNote,
      session,
      exercisesBank,
      localGenerated.wallClockMinutes,
      enrichedExercises,
      recentSavedSyntheses,
    ]
  );

  // Cleanup in-flight Gemini request on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Auto-generate with Gemini on open ONLY when no saved synthesis exists yet
  useEffect(() => {
    if (autoTriggeredRef.current) return;
    autoTriggeredRef.current = true;

    if (savedSynthesis?.text) {
      return;
    }

    // Populate immediately with local fallback so textarea is never blank while Gemini responds
    setEditedText(localGenerated.text);
    void generateWithGemini();
  }, [savedSynthesis?.text, localGenerated.text, generateWithGemini]);

  // Keep local fallback live-updated only when in local mode and not manually edited
  useEffect(() => {
    if (source === 'local' && !isCustomEdited && !generatingAi) {
      setEditedText(localGenerated.text);
    }
  }, [localGenerated.text, source, isCustomEdited, generatingAi]);

  useEffect(() => {
    setCanNativeShare(
      typeof navigator !== 'undefined' && typeof navigator.share === 'function'
    );
  }, []);

  const liveSentenceCount = useMemo(
    () => countSentences(editedText),
    [editedText]
  );

  const hasUnsavedChanges =
    editedText.trim().length > 0 &&
    editedText.trim() !== (savedSynthesis?.text ?? '').trim();

  const handleUseLocalFallback = () => {
    abortRef.current?.abort();
    setGeneratingAi(false);
    setSource('local');
    setIsCustomEdited(false);
    setEditedText(localGenerated.text);
    setAiNotice(null);
  };

  const handleSave = async () => {
    if (!onSave || isReadOnly || !editedText.trim() || saving) return;
    setSaving(true);
    try {
      await onSave(editedText.trim());
      setSource('saved');
      setJustSaved(true);
      window.setTimeout(() => setJustSaved(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(editedText);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 3000);
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator === 'undefined' || !navigator.share) return;
    try {
      await navigator.share({
        title: `Synthèse entraînement — ${session.date}`,
        text: editedText,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-zinc-800 bg-zinc-950 shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-white sm:text-lg">
                  Synthèse de séance à partager
                </h3>
                {savedSynthesis && !hasUnsavedChanges && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    Sauvegardée
                  </span>
                )}
                {source === 'gemini' && !generatingAi && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border border-fuchsia-500/40 bg-fuchsia-500/15 px-2 py-0.5 text-[11px] font-bold text-fuchsia-300"
                    title={
                      aiExamplesCount > 0
                        ? `Modèle ${aiModel ?? 'Gemini'} • Ton calibré avec ${aiExamplesCount} synthèse(s) précédente(s)`
                        : `Modèle ${aiModel ?? 'Gemini'}`
                    }
                  >
                    <Wand2 className="h-3 w-3" />
                    IA Gemini
                    {aiExamplesCount > 0 && ` • ${aiExamplesCount} réf.`}
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                {session.date} • {localGenerated.wallClockMinutes} min •{' '}
                {session.participants.length} participant
                {session.participants.length > 1 ? 's' : ''} •{' '}
                {session.rows.length} exercice
                {session.rows.length > 1 ? 's' : ''} analysé
                {session.rows.length > 1 ? 's' : ''}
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

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Format selector + Coach Note */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                Format de partage
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setFormat('whatsapp');
                    if (source === 'local') setIsCustomEdited(false);
                  }}
                  className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                    format === 'whatsapp'
                      ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  WhatsApp / Club
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormat('plain');
                    if (source === 'local') setIsCustomEdited(false);
                  }}
                  className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                    format === 'plain'
                      ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Texte / E-mail
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="coach-note-input"
                className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-zinc-400"
              >
                Mot du coach (optionnel)
              </label>
              <input
                id="coach-note-input"
                type="text"
                value={coachNote}
                onChange={(e) => {
                  setCoachNote(e.target.value);
                  if (source === 'local') setIsCustomEdited(false);
                }}
                placeholder="Ex : On continue les services jeudi !"
                className="h-[40px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {/* Gemini Action Strip + Sentence Counter */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-bold text-amber-300">
                  Fil conducteur ({localGenerated.axesCount} axe
                  {localGenerated.axesCount > 1 ? 's' : ''})
                </p>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${
                    liveSentenceCount > 5
                      ? 'bg-red-500/25 text-red-200'
                      : 'bg-amber-500/20 text-amber-200'
                  }`}
                >
                  {liveSentenceCount} phrase
                  {liveSentenceCount > 1 ? 's' : ''}
                </span>
              </div>
              <p className="mt-1 leading-relaxed text-amber-100/90">
                {localGenerated.coherenceSummary}
              </p>
            </div>

            <button
              type="button"
              disabled={generatingAi}
              onClick={() => void generateWithGemini()}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-fuchsia-500 px-3.5 py-2 text-xs font-black text-white shadow-md shadow-fuchsia-500/20 transition hover:bg-fuchsia-400 active:scale-95 disabled:opacity-60"
            >
              {generatingAi ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Rédaction IA...
                </>
              ) : (
                <>
                  <Wand2 className="h-3.5 w-3.5" />
                  {source === 'gemini'
                    ? 'Régénérer (Gemini)'
                    : 'Rédiger avec Gemini'}
                </>
              )}
            </button>
          </div>

          {aiNotice && (
            <div className="flex items-start gap-2 rounded-xl border border-zinc-800 bg-zinc-900/80 px-3.5 py-2.5 text-xs text-zinc-300">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p className="leading-relaxed">{aiNotice}</p>
            </div>
          )}

          {/* Editable Ready-to-Copy Synthesis Text */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="synthesis-textarea"
                className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400"
              >
                Message prêt à coller sur WhatsApp (modifiable)
              </label>
              <button
                type="button"
                onClick={handleUseLocalFallback}
                className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-400 hover:text-amber-300"
              >
                <RotateCcw className="h-3 w-3" />
                Version locale rapide
              </button>
            </div>
            <div className="relative">
              <textarea
                id="synthesis-textarea"
                rows={8}
                disabled={generatingAi}
                value={editedText}
                onChange={(e) => {
                  setEditedText(e.target.value);
                  setIsCustomEdited(true);
                }}
                className="w-full rounded-2xl border border-zinc-800 bg-zinc-900/90 p-3.5 font-sans text-sm leading-relaxed text-zinc-100 outline-none focus:border-amber-500 disabled:opacity-50"
              />
              {generatingAi && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-2xl bg-zinc-950/75 px-4 text-center backdrop-blur-[2px]">
                  <Loader2 className="h-6 w-6 animate-spin text-fuchsia-400" />
                  <p className="text-xs font-bold text-white">
                    Analyse des {session.rows.length} exercices et rédaction
                    dans votre ton...
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Google AI Studio (Gemini)
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer Actions: Save + Copy + Native Share */}
        <div className="flex flex-wrap items-center gap-2.5 border-t border-zinc-800 bg-zinc-950 px-5 py-4">
          {!isReadOnly && onSave && (
            <button
              type="button"
              disabled={saving || generatingAi || !editedText.trim()}
              onClick={() => void handleSave()}
              className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold transition active:scale-[0.98] disabled:opacity-40 ${
                justSaved
                  ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                  : hasUnsavedChanges
                    ? 'border-emerald-500/60 bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-emerald-400 hover:text-emerald-300'
              }`}
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Sauvegarde...
                </>
              ) : justSaved ? (
                <>
                  <Check className="h-4 w-4 stroke-[3]" />
                  Sauvegardée !
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  Sauvegarder
                </>
              )}
            </button>
          )}

          <button
            type="button"
            disabled={generatingAi || !editedText.trim()}
            onClick={() => void handleCopy()}
            className={`inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-black transition active:scale-[0.98] disabled:opacity-40 ${
              copied
                ? 'bg-emerald-500 text-zinc-950'
                : 'bg-amber-500 text-zinc-950 shadow-lg shadow-amber-500/20 hover:bg-amber-400'
            }`}
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 stroke-[3]" />
                Synthèse copiée !
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                Copier la synthèse
              </>
            )}
          </button>

          {canNativeShare && (
            <button
              type="button"
              disabled={generatingAi || !editedText.trim()}
              onClick={() => void handleNativeShare()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm font-bold text-white hover:border-amber-400 hover:text-amber-300 disabled:opacity-40"
            >
              <Share2 className="h-4 w-4" />
              Partager
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
