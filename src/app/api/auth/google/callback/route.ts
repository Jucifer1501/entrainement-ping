import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  GOOGLE_OAUTH_COOKIE_NAME,
  GOOGLE_OAUTH_STATE_COOKIE_NAME,
  buildGoogleRedirectUri,
  decryptGoogleSession,
  encryptGoogleSession,
  exchangeCodeForGoogleTokens,
  getGoogleOAuthConfig,
  getGoogleOAuthCookieOptions,
  resolveRequestOrigin,
} from '@/lib/googleOAuthServer';
import {
  SESSION_COOKIE_NAME as VIEWER_SESSION_COOKIE_NAME,
  getSessionCookieOptions as getViewerCookieOptions,
} from '@/lib/serverAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const origin = resolveRequestOrigin(request);
  const url = new URL(request.url);
  const error = url.searchParams.get('error');
  const code = url.searchParams.get('code');
  const returnedState = url.searchParams.get('state');

  const redirectWithError = (message: string) => {
    const res = NextResponse.redirect(
      `${origin}/?google_auth_error=${encodeURIComponent(message)}`
    );
    res.cookies.set(
      GOOGLE_OAUTH_STATE_COOKIE_NAME,
      '',
      getGoogleOAuthCookieOptions(0)
    );
    return res;
  };

  if (error) {
    return redirectWithError(
      error === 'access_denied'
        ? 'Accès Google refusé ou annulé.'
        : `Erreur Google OAuth : ${error}`
    );
  }

  const config = getGoogleOAuthConfig();
  if (!config) {
    return redirectWithError('GOOGLE_CLIENT_SECRET manquant côté serveur.');
  }

  const cookieStore = await cookies();
  const expectedState = cookieStore.get(GOOGLE_OAUTH_STATE_COOKIE_NAME)?.value;

  if (!code || !returnedState || !expectedState || returnedState !== expectedState) {
    return redirectWithError(
      'Session OAuth expirée ou invalide — réessayez de vous connecter.'
    );
  }

  try {
    const redirectUri = buildGoogleRedirectUri(request);
    const exchanged = await exchangeCodeForGoogleTokens({
      code,
      redirectUri,
      config,
    });

    // Preserve any existing refresh_token if Google omitted it on re-auth
    const previous = decryptGoogleSession(
      cookieStore.get(GOOGLE_OAUTH_COOKIE_NAME)?.value
    );
    const merged = {
      ...exchanged,
      refreshToken: exchanged.refreshToken || previous?.refreshToken,
    };

    const response = NextResponse.redirect(`${origin}/?google_auth=ok`);
    response.cookies.set(
      GOOGLE_OAUTH_COOKIE_NAME,
      encryptGoogleSession(merged),
      getGoogleOAuthCookieOptions()
    );
    response.cookies.set(
      GOOGLE_OAUTH_STATE_COOKIE_NAME,
      '',
      getGoogleOAuthCookieOptions(0)
    );
    // Ensure any previous read-only viewer cookie is cleared when signing in as admin
    response.cookies.set(
      VIEWER_SESSION_COOKIE_NAME,
      '',
      getViewerCookieOptions(0)
    );
    return response;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erreur échange jeton Google.';
    return redirectWithError(message);
  }
}
