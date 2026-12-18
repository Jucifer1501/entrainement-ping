import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  GOOGLE_OAUTH_COOKIE_NAME,
  decryptGoogleSession,
  encryptGoogleSession,
  getGoogleOAuthConfig,
  getGoogleOAuthCookieOptions,
  isStoredTokenFresh,
  refreshGoogleAccessToken,
} from '@/lib/googleOAuthServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const config = getGoogleOAuthConfig();
  if (!config) {
    return NextResponse.json(
      {
        configured: false,
        authenticated: false,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get('force') === '1';

  const cookieStore = await cookies();
  const stored = decryptGoogleSession(
    cookieStore.get(GOOGLE_OAUTH_COOKIE_NAME)?.value
  );

  if (!stored) {
    return NextResponse.json(
      {
        configured: true,
        authenticated: false,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Fast path: access token is still fresh and caller didn't force refresh
  if (!forceRefresh && isStoredTokenFresh(stored)) {
    return NextResponse.json(
      {
        configured: true,
        authenticated: true,
        accessToken: stored.accessToken,
        expiresAt: stored.expiresAt,
        hasRefreshToken: Boolean(stored.refreshToken),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Refresh silently server-side using the stored refresh_token
  if (stored.refreshToken) {
    const refreshed = await refreshGoogleAccessToken({
      refreshToken: stored.refreshToken,
      config,
    });

    if (refreshed.session) {
      const response = NextResponse.json(
        {
          configured: true,
          authenticated: true,
          accessToken: refreshed.session.accessToken,
          expiresAt: refreshed.session.expiresAt,
          hasRefreshToken: Boolean(refreshed.session.refreshToken),
          refreshed: true,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
      response.cookies.set(
        GOOGLE_OAUTH_COOKIE_NAME,
        encryptGoogleSession(refreshed.session),
        getGoogleOAuthCookieOptions()
      );
      return response;
    }

    if (refreshed.invalidGrant) {
      const response = NextResponse.json(
        {
          configured: true,
          authenticated: false,
          expired: true,
          error:
            'Session Google expirée ou révoquée — veuillez vous reconnecter.',
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
      response.cookies.set(
        GOOGLE_OAUTH_COOKIE_NAME,
        '',
        getGoogleOAuthCookieOptions(0)
      );
      return response;
    }

    // Transient network error while existing access token is still valid (inside 5-min buffer)
    if (!forceRefresh && Date.now() < stored.expiresAt - 10_000) {
      return NextResponse.json(
        {
          configured: true,
          authenticated: true,
          accessToken: stored.accessToken,
          expiresAt: stored.expiresAt,
          hasRefreshToken: true,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      {
        configured: true,
        authenticated: false,
        error: refreshed.error || 'Renouvellement Google temporairement indisponible.',
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // No refresh_token stored and access_token expired
  if (!forceRefresh && Date.now() < stored.expiresAt - 10_000) {
    return NextResponse.json(
      {
        configured: true,
        authenticated: true,
        accessToken: stored.accessToken,
        expiresAt: stored.expiresAt,
        hasRefreshToken: false,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const response = NextResponse.json(
    {
      configured: true,
      authenticated: false,
      expired: true,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
  response.cookies.set(
    GOOGLE_OAUTH_COOKIE_NAME,
    '',
    getGoogleOAuthCookieOptions(0)
  );
  return response;
}
