import { createHash, randomBytes } from 'node:crypto';

export function createAuthCodeVerifier(): string {
  return randomBytes(32).toString('base64url');
}

export function createAuthCodeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function isValidAuthCodeVerifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._~-]{43,128}$/.test(value);
}

export function isValidAuthHandoffCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}
