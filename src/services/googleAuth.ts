'use client';

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const TOKEN_REFRESH_BUFFER_MS = 15 * 60 * 1000; // Refresh proactively 15 min before 60-min expiry
const SILENT_REFRESH_TIMEOUT_MS = 8_000;
const SERVER_TOKEN_TIMEOUT_MS = 10_000;
const INTERACTIVE_OAUTH_TIMEOUT_MS = 45_000;
const PERSISTED_TOKEN_KEY = 'pingcoach_oauth_token_v2';
const LEGACY_SESSION_TOKEN_KEY = 'pingcoach_oauth_session_v1';

const PLACEHOLDER_CLIENT_IDS = new Set([
  'COLLE_ICI_TON_CLIENT_ID',
  'votre-client-id.apps.googleusercontent.com',
]);

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: {
    prompt?: '' | 'consent' | 'select_account';
  }) => void;
}

interface ServerGoogleTokenApiResponse {
  configured?: boolean;
  authenticated?: boolean;
  accessToken?: string;
  expiresAt?: number;
  hasRefreshToken?: boolean;
  expired?: boolean;
  error?: string;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (response: GoogleTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GoogleTokenClient;
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export interface AuthState {
  isSignedIn: boolean;
  accessToken: string | null;
  expiresAt: number | null;
  clientId: string;
  gisLoaded: boolean;
}

const RUNTIME_CLIENT_ID_KEY = 'pingcoach_custom_client_id';
const RUNTIME_SPREADSHEET_ID_KEY = 'pingcoach_custom_spreadsheet_id';
export const DEFAULT_SPREADSHEET_ID =
  '1vCbfHGjbceR-BZUZPLoOG2mkHf4UnFYb2fd65vsYNHE';

function cleanClientId(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || PLACEHOLDER_CLIENT_IDS.has(trimmed)) return '';
  return trimmed;
}

export function hasCustomRuntimeClientId(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    cleanClientId(window.localStorage.getItem(RUNTIME_CLIENT_ID_KEY))
  );
}

export function getConfiguredClientId(): string {
  if (typeof window !== 'undefined') {
    const custom = cleanClientId(
      window.localStorage.getItem(RUNTIME_CLIENT_ID_KEY)
    );
    if (custom) return custom;
  }
  return cleanClientId(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);
}

export function setCustomClientId(clientId: string): void {
  if (typeof window === 'undefined') return;
  const trimmed = cleanClientId(clientId);
  if (trimmed) {
    window.localStorage.setItem(RUNTIME_CLIENT_ID_KEY, trimmed);
  } else {
    window.localStorage.removeItem(RUNTIME_CLIENT_ID_KEY);
  }
}

export function getConfiguredSpreadsheetId(): string {
  if (typeof window !== 'undefined') {
    const custom = window.localStorage.getItem(RUNTIME_SPREADSHEET_ID_KEY);
    if (custom && custom.trim()) return custom.trim();
  }
  return (
    process.env.NEXT_PUBLIC_SPREADSHEET_ID?.trim() || DEFAULT_SPREADSHEET_ID
  );
}

export function setCustomSpreadsheetId(spreadsheetId: string): void {
  if (typeof window === 'undefined') return;
  const trimmed = spreadsheetId.trim();
  if (trimmed) {
    window.localStorage.setItem(RUNTIME_SPREADSHEET_ID_KEY, trimmed);
  } else {
    window.localStorage.removeItem(RUNTIME_SPREADSHEET_ID_KEY);
  }
}

class GoogleAuthManager {
  private accessToken: string | null = null;
  private expiresAt: number | null = null;
  private serverOAuthConfigured: boolean | null = null;
  private hasServerRefreshToken = false;
  private inFlightPromise: Promise<string> | null = null;
  private serverSyncPromise: Promise<string | null> | null = null;
  private listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  private persistSession(): void {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.removeItem(LEGACY_SESSION_TOKEN_KEY);
    } catch {
      // Ignore sessionStorage errors
    }
    try {
      if (this.accessToken && this.expiresAt) {
        window.localStorage.setItem(
          PERSISTED_TOKEN_KEY,
          JSON.stringify({
            accessToken: this.accessToken,
            expiresAt: this.expiresAt,
            hasServerRefreshToken: this.hasServerRefreshToken,
          })
        );
      } else {
        window.localStorage.removeItem(PERSISTED_TOKEN_KEY);
      }
    } catch {
      // Ignore localStorage errors in restricted contexts
    }
  }

  /**
   * Restores a non-expired OAuth token from localStorage (survives PWA reloads & tab switches).
   */
  restoreSession(): boolean {
    if (typeof window === 'undefined') return false;
    if (this.accessToken && !this.isTokenExpired()) return true;
    try {
      const raw =
        window.localStorage.getItem(PERSISTED_TOKEN_KEY) ??
        window.sessionStorage.getItem(LEGACY_SESSION_TOKEN_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as {
        accessToken?: string;
        expiresAt?: number;
        hasServerRefreshToken?: boolean;
      };
      if (
        parsed.accessToken &&
        typeof parsed.expiresAt === 'number' &&
        Date.now() < parsed.expiresAt - 15_000
      ) {
        this.accessToken = parsed.accessToken;
        this.expiresAt = parsed.expiresAt;
        this.hasServerRefreshToken = Boolean(parsed.hasServerRefreshToken);
        this.persistSession();
        this.emit();
        return true;
      }
      window.localStorage.removeItem(PERSISTED_TOKEN_KEY);
      window.sessionStorage.removeItem(LEGACY_SESSION_TOKEN_KEY);
      return false;
    } catch {
      return false;
    }
  }

  /**
   * Fetches or silently refreshes the Google access_token from the server-side
   * encrypted HttpOnly refresh_token cookie (/api/auth/google/token).
   * Works transparently across hours/days and on iPhone Chrome without any popup!
   */
  async syncFromServerSession(force = false): Promise<string | null> {
    if (typeof window === 'undefined') return null;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return this.accessToken && !this.isTokenExpired()
        ? this.accessToken
        : null;
    }

    if (this.serverSyncPromise) {
      return this.serverSyncPromise;
    }

    this.serverSyncPromise = (async () => {
      const controller = new AbortController();
      const timer = window.setTimeout(
        () => controller.abort(),
        SERVER_TOKEN_TIMEOUT_MS
      );
      try {
        const res = await fetch(
          force ? '/api/auth/google/token?force=1' : '/api/auth/google/token',
          {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal,
          }
        );

        const data = (await res
          .json()
          .catch(() => ({}))) as ServerGoogleTokenApiResponse;

        if (typeof data.configured === 'boolean') {
          this.serverOAuthConfigured = data.configured;
        }

        if (res.ok && data.authenticated && data.accessToken && data.expiresAt) {
          this.accessToken = data.accessToken;
          this.expiresAt = data.expiresAt;
          this.hasServerRefreshToken = Boolean(data.hasRefreshToken);
          this.persistSession();
          this.emit();
          return data.accessToken;
        }

        if (data.expired) {
          this.hasServerRefreshToken = false;
          if (!this.accessToken || this.isTokenExpired() || force) {
            this.accessToken = null;
            this.expiresAt = null;
            this.persistSession();
            this.emit();
          }
        }

        return null;
      } catch {
        return null;
      } finally {
        window.clearTimeout(timer);
        this.serverSyncPromise = null;
      }
    })();

    return this.serverSyncPromise;
  }

  getToken(): string | null {
    return this.accessToken;
  }

  getExpiresAt(): number | null {
    return this.expiresAt;
  }

  isSignedIn(): boolean {
    return Boolean(this.accessToken);
  }

  isPersistentServerSession(): boolean {
    return this.hasServerRefreshToken;
  }

  isTokenExpired(): boolean {
    if (!this.accessToken || !this.expiresAt) return true;
    return Date.now() >= this.expiresAt;
  }

  isTokenNearExpiry(): boolean {
    if (!this.accessToken || !this.expiresAt) return true;
    return Date.now() >= this.expiresAt - TOKEN_REFRESH_BUFFER_MS;
  }

  isGisReady(): boolean {
    return Boolean(
      typeof window !== 'undefined' && window.google?.accounts?.oauth2
    );
  }

  /**
   * Starts interactive Google Sign-In:
   * - Prefers server-side OAuth 2.0 Authorization Code flow (/api/auth/google/start)
   *   which issues a long-lived refresh_token in an HttpOnly cookie (zero popups, survives days/iPhone lock).
   * - Falls back cleanly to client-side GIS popup if server OAuth isn't configured.
   */
  async signInInteractive(): Promise<'redirecting' | 'gis'> {
    if (typeof window !== 'undefined' && !hasCustomRuntimeClientId()) {
      if (this.serverOAuthConfigured === null) {
        const existing = await this.syncFromServerSession(false);
        if (existing) {
          return 'gis';
        }
      }
      if (this.serverOAuthConfigured) {
        window.location.assign('/api/auth/google/start');
        return 'redirecting';
      }
    }

    await this.signIn('select_account');
    return 'gis';
  }

  /**
   * Interactive Google Sign-In (client-side GIS fallback).
   */
  async signIn(
    prompt: '' | 'consent' | 'select_account' = 'select_account'
  ): Promise<string> {
    return this.requestToken(prompt);
  }

  /**
   * Forces a fresh token (used if Sheets API returns 401 Unauthorized).
   * Tries server-side refresh_token first, then silent GIS, never hangs.
   */
  async forceRefreshToken(): Promise<string> {
    const serverToken = await this.syncFromServerSession(true);
    if (serverToken) {
      return serverToken;
    }

    this.accessToken = null;
    this.expiresAt = null;
    this.persistSession();
    try {
      return await this.requestToken('');
    } catch {
      this.emit();
      throw new Error(
        'Session Google expirée — cliquez sur le bouton Google en haut pour vous reconnecter.'
      );
    }
  }

  /**
   * Ensures a valid non-expired token before every Sheets read/write.
   * Silently refreshes via server refresh_token (or GIS) 15 minutes before expiry.
   */
  async ensureValidToken(): Promise<string> {
    if (this.accessToken && !this.isTokenNearExpiry()) {
      return this.accessToken;
    }

    // 1. Server-side refresh_token renewal (zero popups, works reliably on iPhone Chrome)
    const serverToken = await this.syncFromServerSession(
      Boolean(this.accessToken && this.isTokenNearExpiry())
    );
    if (serverToken) {
      return serverToken;
    }

    // 2. Fallback to silent GIS renewal if server session isn't active
    try {
      return await this.requestToken('');
    } catch {
      // If current token is not yet hard-expired (only inside the 15-min buffer), still use it!
      if (this.accessToken && !this.isTokenExpired()) {
        return this.accessToken;
      }
      this.accessToken = null;
      this.expiresAt = null;
      this.hasServerRefreshToken = false;
      this.persistSession();
      this.emit();
      throw new Error(
        'Session Google expirée — cliquez sur le bouton Google en haut pour vous reconnecter.'
      );
    }
  }

  /**
   * Proactively refreshes in the background without ever interrupting the user.
   */
  async refreshSilentlyIfNeeded(): Promise<string | null> {
    if (this.accessToken && !this.isTokenNearExpiry()) {
      return this.accessToken;
    }

    if (this.hasServerRefreshToken || this.serverOAuthConfigured) {
      const serverToken = await this.syncFromServerSession(
        Boolean(this.accessToken && this.isTokenNearExpiry())
      );
      if (serverToken) {
        return serverToken;
      }
    }

    if (!this.accessToken) return null;
    try {
      return await this.requestToken('');
    } catch {
      return null;
    }
  }

  signOut(): void {
    const current = this.accessToken;
    this.accessToken = null;
    this.expiresAt = null;
    this.hasServerRefreshToken = false;
    this.persistSession();

    if (typeof window !== 'undefined') {
      void fetch('/api/auth/google/logout', {
        method: 'POST',
        credentials: 'same-origin',
      }).catch(() => {});

      if (current && window.google?.accounts?.oauth2) {
        try {
          window.google.accounts.oauth2.revoke(current);
        } catch {
          // Ignore revoke errors offline
        }
      }
    }
    this.emit();
  }

  private requestToken(
    prompt: '' | 'consent' | 'select_account'
  ): Promise<string> {
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }

    const clientId = getConfiguredClientId();
    if (!clientId) {
      return Promise.reject(
        new Error(
          'NEXT_PUBLIC_GOOGLE_CLIENT_ID non configuré (ou valeur factice). Renseignez votre vrai Client ID OAuth dans .env.local ou via l’icône Paramètres.'
        )
      );
    }

    if (!this.isGisReady()) {
      return Promise.reject(
        new Error(
          'Google Identity Services non chargé (vérifiez la connexion réseau ou rechargez la page).'
        )
      );
    }

    this.inFlightPromise = new Promise<string>((resolve, reject) => {
      let settled = false;
      const timeoutMs =
        prompt === ''
          ? SILENT_REFRESH_TIMEOUT_MS
          : INTERACTIVE_OAUTH_TIMEOUT_MS;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.inFlightPromise = null;
          reject(
            new Error(
              prompt === ''
                ? 'Délai de rafraîchissement silencieux dépassé.'
                : 'La fenêtre de connexion Google a expiré ou a été bloquée par le navigateur.'
            )
          );
        }
      }, timeoutMs);

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (timer !== null) window.clearTimeout(timer);
        this.inFlightPromise = null;
        fn();
      };

      try {
        const client = window.google!.accounts!.oauth2!.initTokenClient({
          client_id: clientId,
          scope: SHEETS_SCOPE,
          callback: (response) => {
            if (response.error || !response.access_token) {
              finish(() =>
                reject(
                  new Error(
                    response.error_description ||
                      response.error ||
                      'Authentification Google refusée.'
                  )
                )
              );
              return;
            }
            const expiresInSec = Number(response.expires_in ?? 3600);
            this.accessToken = response.access_token;
            this.expiresAt = Date.now() + expiresInSec * 1000;
            this.persistSession();
            this.emit();
            finish(() => resolve(response.access_token!));
          },
          error_callback: (err) => {
            finish(() =>
              reject(
                new Error(
                  err.message || err.type || 'Popup OAuth fermée ou bloquée.'
                )
              )
            );
          },
        });

        client.requestAccessToken({ prompt });
      } catch (err) {
        finish(() =>
          reject(
            err instanceof Error
              ? err
              : new Error('Erreur initialisation Google Identity Services.')
          )
        );
      }
    });

    return this.inFlightPromise;
  }
}

export const googleAuth = new GoogleAuthManager();
