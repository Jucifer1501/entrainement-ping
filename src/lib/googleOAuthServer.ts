import crypto from 'node:crypto';

export const GOOGLE_OAUTH_COOKIE_NAME = 'pingcoach_google_oauth';
export const GOOGLE_OAUTH_STATE_COOKIE_NAME = 'pingcoach_google_oauth_state';
export const GOOGLE_OAUTH_COOKIE_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
export const GOOGLE_SHEETS_SCOPE =
  'https://www.googleapis.com/auth/spreadsheets';

const SERVER_TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh proactively 5 min before expiry
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

export interface StoredGoogleOAuthSession {
  accessToken: string;
  /** Epoch milliseconds */
  expiresAt: number;
  refreshToken?: string;
  updatedAt: number;
}

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
}

export function getGoogleOAuthConfig(): GoogleOAuthConfig | null {
  const clientId = (
    process.env.GOOGLE_CLIENT_ID ||
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
    ''
  ).trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    return null;
  }
  return { clientId, clientSecret };
}

export function isServerGoogleOAuthConfigured(): boolean {
  return getGoogleOAuthConfig() !== null;
}

function deriveEncryptionKey(secretSeed?: string): Buffer {
  const seed =
    secretSeed ??
    `${process.env.GOOGLE_OAUTH_COOKIE_SECRET?.trim() || ''}::${process.env.AUTH_SESSION_SECRET?.trim() || ''}::${process.env.GOOGLE_CLIENT_SECRET?.trim() || ''}::pingcoach-google-oauth-v1`;
  return crypto.createHash('sha256').update(seed).digest();
}

function base64UrlEncode(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

/**
 * Encrypts a Google OAuth token bundle with AES-256-GCM for storage in an HttpOnly cookie.
 */
export function encryptGoogleSession(
  session: StoredGoogleOAuthSession,
  secretSeed?: string
): string {
  const key = deriveEncryptionKey(secretSeed);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(session), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${base64UrlEncode(iv)}.${base64UrlEncode(authTag)}.${base64UrlEncode(ciphertext)}`;
}

/**
 * Decrypts and validates a Google OAuth token bundle from the HttpOnly cookie.
 */
export function decryptGoogleSession(
  sealed: string | undefined | null,
  secretSeed?: string
): StoredGoogleOAuthSession | null {
  if (!sealed) return null;
  const parts = sealed.split('.');
  if (parts.length !== 3) return null;

  const [ivStr, tagStr, dataStr] = parts;
  if (!ivStr || !tagStr || !dataStr) return null;

  try {
    const key = deriveEncryptionKey(secretSeed);
    const iv = base64UrlDecode(ivStr);
    const authTag = base64UrlDecode(tagStr);
    const ciphertext = base64UrlDecode(dataStr);

    if (iv.length !== 12 || authTag.length !== 16) return null;

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');

    const parsed = JSON.parse(plaintext) as Partial<StoredGoogleOAuthSession>;
    if (
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken ||
      typeof parsed.expiresAt !== 'number'
    ) {
      return null;
    }

    return {
      accessToken: parsed.accessToken,
      expiresAt: parsed.expiresAt,
      refreshToken:
        typeof parsed.refreshToken === 'string' && parsed.refreshToken
          ? parsed.refreshToken
          : undefined,
      updatedAt:
        typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function getGoogleOAuthCookieOptions(
  maxAgeSeconds = GOOGLE_OAUTH_COOKIE_TTL_SECONDS
) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export function resolveRequestOrigin(request: Request): string {
  const url = new URL(request.url);
  const forwardedHost = request.headers.get('x-forwarded-host')?.trim();
  const forwardedProto = request.headers.get('x-forwarded-proto')?.trim();
  if (forwardedHost) {
    const proto = forwardedProto || (forwardedHost.startsWith('localhost') ? 'http' : 'https');
    return `${proto}://${forwardedHost}`;
  }
  return url.origin;
}

export function buildGoogleRedirectUri(request: Request): string {
  return `${resolveRequestOrigin(request)}/api/auth/google/callback`;
}

export function generateOAuthState(): string {
  return crypto.randomBytes(24).toString('hex');
}

export function isStoredTokenFresh(
  session: StoredGoogleOAuthSession,
  nowMs = Date.now()
): boolean {
  return nowMs < session.expiresAt - SERVER_TOKEN_REFRESH_BUFFER_MS;
}

interface GoogleTokenApiResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

/**
 * Exchanges an OAuth 2.0 authorization code for an access_token + long-lived refresh_token.
 */
export async function exchangeCodeForGoogleTokens(params: {
  code: string;
  redirectUri: string;
  config: GoogleOAuthConfig;
}): Promise<StoredGoogleOAuthSession> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.config.clientId,
    client_secret: params.config.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: 'authorization_code',
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    cache: 'no-store',
  });

  const data = (await res
    .json()
    .catch(() => ({}))) as GoogleTokenApiResponse;

  if (!res.ok || !data.access_token) {
    throw new Error(
      data.error_description ||
        data.error ||
        `Échec échange code OAuth Google (${res.status}).`
    );
  }

  const expiresInSec = Number(data.expires_in ?? 3600);
  const now = Date.now();
  return {
    accessToken: data.access_token,
    expiresAt: now + expiresInSec * 1000,
    refreshToken: data.refresh_token,
    updatedAt: now,
  };
}

/**
 * Uses a stored refresh_token to mint a brand-new 60-min access_token server-side
 * without any browser popup or user interaction.
 */
export async function refreshGoogleAccessToken(params: {
  refreshToken: string;
  config: GoogleOAuthConfig;
}): Promise<{
  session?: StoredGoogleOAuthSession;
  invalidGrant?: boolean;
  error?: string;
}> {
  const body = new URLSearchParams({
    client_id: params.config.clientId,
    client_secret: params.config.clientSecret,
    refresh_token: params.refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    cache: 'no-store',
  });

  const data = (await res
    .json()
    .catch(() => ({}))) as GoogleTokenApiResponse;

  if (!res.ok || !data.access_token) {
    const isInvalidGrant =
      data.error === 'invalid_grant' || res.status === 400 || res.status === 401;
    return {
      invalidGrant: isInvalidGrant,
      error:
        data.error_description ||
        data.error ||
        `Échec renouvellement jeton Google (${res.status}).`,
    };
  }

  const expiresInSec = Number(data.expires_in ?? 3600);
  const now = Date.now();
  return {
    session: {
      accessToken: data.access_token,
      expiresAt: now + expiresInSec * 1000,
      // Google usually omits refresh_token on refresh; always preserve the existing one!
      refreshToken: data.refresh_token || params.refreshToken,
      updatedAt: now,
    },
  };
}

export async function revokeGoogleTokenBestEffort(token: string): Promise<void> {
  if (!token) return;
  try {
    await fetch(
      `${GOOGLE_REVOKE_ENDPOINT}?token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        cache: 'no-store',
      }
    );
  } catch {
    // Ignore revoke failures
  }
}
