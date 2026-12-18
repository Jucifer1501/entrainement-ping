import { describe, expect, it } from 'vitest';
import {
  decryptGoogleSession,
  encryptGoogleSession,
  isStoredTokenFresh,
  type StoredGoogleOAuthSession,
} from './googleOAuthServer';

describe('googleOAuthServer (encrypted HttpOnly refresh_token session)', () => {
  const testSecret = 'unit-test-secret-seed-pingcoach-2026';

  it('encrypts and decrypts a Google OAuth session bundle including refresh_token', () => {
    const original: StoredGoogleOAuthSession = {
      accessToken: 'ya29.test-access-token',
      expiresAt: Date.now() + 3600 * 1000,
      refreshToken: '1//0g-test-refresh-token',
      updatedAt: Date.now(),
    };

    const sealed = encryptGoogleSession(original, testSecret);
    expect(sealed).not.toContain(original.accessToken);
    expect(sealed).not.toContain(original.refreshToken!);

    const decrypted = decryptGoogleSession(sealed, testSecret);
    expect(decrypted).toEqual(original);
  });

  it('rejects tampered cookies or wrong secret keys', () => {
    const sealed = encryptGoogleSession(
      {
        accessToken: 'ya29.abc',
        expiresAt: Date.now() + 3600 * 1000,
        refreshToken: '1//xyz',
        updatedAt: Date.now(),
      },
      testSecret
    );

    expect(decryptGoogleSession(sealed, 'different-secret')).toBeNull();
    expect(decryptGoogleSession(`${sealed}tampered`, testSecret)).toBeNull();
    expect(decryptGoogleSession('not-a-valid-cookie', testSecret)).toBeNull();
  });

  it('checks token freshness with a 5-minute proactive refresh buffer', () => {
    const now = 1_700_000_000_000;
    const fresh: StoredGoogleOAuthSession = {
      accessToken: 'ya29.fresh',
      expiresAt: now + 20 * 60 * 1000,
      updatedAt: now,
    };
    const nearExpiry: StoredGoogleOAuthSession = {
      accessToken: 'ya29.near',
      expiresAt: now + 3 * 60 * 1000,
      updatedAt: now,
    };

    expect(isStoredTokenFresh(fresh, now)).toBe(true);
    expect(isStoredTokenFresh(nearExpiry, now)).toBe(false);
  });
});
