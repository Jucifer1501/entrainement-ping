import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  GOOGLE_OAUTH_COOKIE_NAME,
  GOOGLE_OAUTH_STATE_COOKIE_NAME,
  decryptGoogleSession,
  getGoogleOAuthCookieOptions,
  revokeGoogleTokenBestEffort,
} from '@/lib/googleOAuthServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const cookieStore = await cookies();
  const stored = decryptGoogleSession(
    cookieStore.get(GOOGLE_OAUTH_COOKIE_NAME)?.value
  );

  if (stored?.refreshToken) {
    await revokeGoogleTokenBestEffort(stored.refreshToken);
  } else if (stored?.accessToken) {
    await revokeGoogleTokenBestEffort(stored.accessToken);
  }

  const response = NextResponse.json(
    { ok: true },
    { headers: { 'Cache-Control': 'no-store' } }
  );
  response.cookies.set(
    GOOGLE_OAUTH_COOKIE_NAME,
    '',
    getGoogleOAuthCookieOptions(0)
  );
  response.cookies.set(
    GOOGLE_OAUTH_STATE_COOKIE_NAME,
    '',
    getGoogleOAuthCookieOptions(0)
  );
  return response;
}
