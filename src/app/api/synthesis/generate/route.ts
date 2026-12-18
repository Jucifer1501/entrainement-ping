import { NextResponse } from 'next/server';
import {
  generateSynthesisWithGemini,
  type GenerateSynthesisPayload,
  type SynthesisExerciseDetail,
} from '@/lib/geminiSynthesis';
import type { SynthesisFormat } from '@/services/sessionSynthesis';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clampString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function parseExercises(raw: unknown): SynthesisExerciseDetail[] {
  if (!Array.isArray(raw)) return [];
  const items: SynthesisExerciseDetail[] = [];
  for (let i = 0; i < Math.min(raw.length, 40); i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const exerciseName = clampString(obj.exerciseName, 160);
    if (!exerciseName) continue;
    const orderNum =
      typeof obj.order === 'number' && Number.isFinite(obj.order)
        ? Math.max(1, Math.round(obj.order))
        : i + 1;
    const durationNum =
      typeof obj.durationMin === 'number' && Number.isFinite(obj.durationMin)
        ? Math.max(1, Math.min(300, Math.round(obj.durationMin)))
        : 10;

    items.push({
      order: orderNum,
      axis: clampString(obj.axis, 120),
      exerciseName,
      durationMin: durationNum,
      details: clampString(obj.details, 280) || undefined,
      groupTag: clampString(obj.groupTag, 60) || null,
      technicalFocus: clampString(obj.technicalFocus, 240) || undefined,
      description: clampString(obj.description, 400) || undefined,
      picotCompatibility: clampString(obj.picotCompatibility, 40) || undefined,
      niveauCible: clampString(obj.niveauCible, 40) || undefined,
    });
  }
  return items;
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          'Clé GEMINI_API_KEY non configurée sur le serveur. Ajoutez-la dans .env.local ou Vercel.',
        code: 'MISSING_API_KEY',
      },
      { status: 503 }
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = (await request.json()) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json(
        { error: 'Requête JSON invalide.', code: 'BAD_REQUEST' },
        { status: 400 }
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Corps JSON illisible.', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  const exercises = parseExercises(body.exercises);
  if (exercises.length === 0) {
    return NextResponse.json(
      {
        error: 'Aucun exercice fourni pour générer la synthèse.',
        code: 'BAD_REQUEST',
      },
      { status: 400 }
    );
  }

  const format: SynthesisFormat =
    body.format === 'plain' ? 'plain' : 'whatsapp';

  const recentSavedSyntheses = Array.isArray(body.recentSavedSyntheses)
    ? body.recentSavedSyntheses
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim().slice(0, 800))
        .filter((s) => s.length >= 40)
        .slice(0, 3)
    : [];

  const payload: GenerateSynthesisPayload = {
    date: clampString(body.date, 40) || new Date().toISOString().slice(0, 10),
    wallClockMinutes:
      typeof body.wallClockMinutes === 'number' &&
      Number.isFinite(body.wallClockMinutes)
        ? Math.max(0, Math.min(600, Math.round(body.wallClockMinutes)))
        : 0,
    participantsCount:
      typeof body.participantsCount === 'number' &&
      Number.isFinite(body.participantsCount)
        ? Math.max(0, Math.min(200, Math.round(body.participantsCount)))
        : 0,
    format,
    coachNote: clampString(body.coachNote, 240) || undefined,
    exercises,
    recentSavedSyntheses,
  };

  try {
    const result = await generateSynthesisWithGemini(payload, apiKey);
    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erreur inconnue API Gemini.';
    return NextResponse.json(
      { error: message, code: 'GEMINI_ERROR' },
      { status: 502 }
    );
  }
}
