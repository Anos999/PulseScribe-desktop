import { describe, expect, it } from 'vitest';
import {
  createAuthCodeChallenge,
  createAuthCodeVerifier,
  isValidAuthCodeVerifier,
  isValidAuthHandoffCode,
} from '../src/main/authHandoff';

describe('desktop auth handoff PKCE helpers', () => {
  it('creates a URL-safe verifier and its SHA-256 challenge', () => {
    const verifier = createAuthCodeVerifier();

    expect(isValidAuthCodeVerifier(verifier)).toBe(true);
    expect(createAuthCodeChallenge(verifier)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('matches the PKCE S256 challenge for a known verifier', () => {
    expect(
      createAuthCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')
    ).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('accepts only opaque URL-safe handoff codes', () => {
    expect(isValidAuthHandoffCode('A'.repeat(43))).toBe(true);
    expect(isValidAuthHandoffCode('short')).toBe(false);
    expect(isValidAuthHandoffCode('a'.repeat(42) + '+')).toBe(false);
  });
});
