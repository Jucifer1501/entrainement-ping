import { NextResponse } from 'next/server';
import {
  GOOGLE_OAUTH_STATE_COOKIE_NAME,
  GOOGLE_SHEETS_SCOPE,
  buildGoogleRedirectUri,
  generateOAuthState,
  getGoogleOAuthConfig,
  getGoogleOAuthCookieOptions,
  resolveRequestOrigin,
} from '@/lib/googleOAuthServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const config = getGoogleOAuthConfig();
  const origin = resolveRequestOrigin(request);

  if (!config) {
    return NextResponse.redirect(
      `${origin}/?google_auth_error=${encodeURIComponent(
        'OAuth serveur non configuré (GOOGLE_CLIENT_SECRET manquant).'
      )}`
    );
  }

  const state = generateOAuthState();
  const redirectUri = buildGoogleRedirectUri(request);

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', config.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', GOOGLE_SHEETS_SCOPE);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('prompt', 'consent select_account');
  authUrl.searchParams.set('state', state);

  const response = NextResponse.redirect(authUrl.toString());
  response.cookies.set(
    GOOGLE_OAUTH_STATE_COOKIE_NAME,
    state,
    getGoogleOAuthCookieOptions(10 * 60) // 10 minutes
  );
  return response;
}
