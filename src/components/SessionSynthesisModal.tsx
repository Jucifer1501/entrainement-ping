'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  MessageSquare,
  RotateCcw,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import {
  generateSessionSynthesis,
  type ArchivedSessionGroup,
  type SynthesisFormat,
} from '@/services/sessionSynthesis';
import type { Exercise } from '@/types';

interface SessionSynthesisModalProps {
  session: ArchivedSessionGroup;
  exercisesBank: readonly Exercise[];
  onClose: () => void;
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
  onClose,
}: SessionSynthesisModalProps) {
  const [format, setFormat] = useState<SynthesisFormat>('whatsapp');
  const [coachNote, setCoachNote] = useState('');
  const [editedText, setEditedText] = useState('');
  const [isCustomEdited, setIsCustomEdited] = useState(false);
  const [copied, setCopied] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);

  const generated = useMemo(
    () =>
      generateSessionSynthesis({
        session,
        exercisesBank,
        format,
        coachNote,
      }),
    [session, exercisesBank, format, coachNote]
  );

  // Keep editable textarea synchronized unless user manually edited it
  useEffect(() => {
    if (!isCustomEdited) {
      setEditedText(generated.text);
    }
  }, [generated.text, isCustomEdited]);

  useEffect(() => {
    setCanNativeShare(
      typeof navigator !== 'undefined' && typeof navigator.share === 'function'
    );
  }, []);

  const handleResetGenerated = () => {
    setIsCustomEdited(false);
    setEditedText(generated.text);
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
              <h3 className="text-base font-bold text-white sm:text-lg">
                Synthèse de séance à partager
              </h3>
              <p className="text-xs text-zinc-400">
                {session.date} • {generated.wallClockMinutes} min •{' '}
                {session.participants.length} participant
                {session.participants.length > 1 ? 's' : ''}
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
                    setIsCustomEdited(false);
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
                    setIsCustomEdited(false);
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
                  setIsCustomEdited(false);
                }}
                placeholder="Ex : Super intensité, rendez-vous jeudi !"
                className="h-[40px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {/* Coherence Highlight Pill */}
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-amber-300">
                Fil conducteur ({generated.axesCount} axe
                {generated.axesCount > 1 ? 's' : ''})
              </p>
              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-amber-200">
                {generated.sentenceCount} phrase
                {generated.sentenceCount > 1 ? 's' : ''}
              </span>
            </div>
            <p className="mt-1 leading-relaxed text-amber-100/90">
              {generated.coherenceSummary}
            </p>
          </div>

          {/* Editable Ready-to-Copy Synthesis Text */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="synthesis-textarea"
                className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400"
              >
                Message court prêt à coller sur WhatsApp (modifiable)
              </label>
              {isCustomEdited && (
                <button
                  type="button"
                  onClick={handleResetGenerated}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-amber-400 hover:underline"
                >
                  <RotateCcw className="h-3 w-3" />
                  Régénérer
                </button>
              )}
            </div>
            <textarea
              id="synthesis-textarea"
              rows={8}
              value={editedText}
              onChange={(e) => {
                setEditedText(e.target.value);
                setIsCustomEdited(true);
              }}
              className="w-full rounded-2xl border border-zinc-800 bg-zinc-900/90 p-3.5 font-sans text-sm leading-relaxed text-zinc-100 outline-none focus:border-amber-500"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center gap-2.5 border-t border-zinc-800 bg-zinc-950 px-5 py-4">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className={`inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-black transition active:scale-[0.98] ${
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
              onClick={() => void handleNativeShare()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm font-bold text-white hover:border-amber-400 hover:text-amber-300"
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
