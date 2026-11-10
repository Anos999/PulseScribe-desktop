import { describe, expect, it } from 'vitest';
import { isAllowedListenQuery } from './index';

const baseQuery =
  'model=nova-2&encoding=linear16&sample_rate=16000&channels=1&interim_results=true&punctuate=true&smart_format=true';

describe('Deepgram query policy', () => {
  it('allows the fixed transcription configuration for free users', () => {
    expect(isAllowedListenQuery(new URLSearchParams(baseQuery), 'FREE')).toBe(true);
  });

  it('allows diarization only for Pro users', () => {
    const params = new URLSearchParams(`${baseQuery}&diarize=true`);
    expect(isAllowedListenQuery(params, 'PRO')).toBe(true);
    expect(isAllowedListenQuery(params, 'PLUS')).toBe(false);
  });

  it('rejects parameters that could alter service usage', () => {
    expect(isAllowedListenQuery(new URLSearchParams(`${baseQuery}&tier=PRO`), 'FREE')).toBe(false);
    expect(isAllowedListenQuery(new URLSearchParams(`${baseQuery}&model=nova-3`), 'PRO')).toBe(false);
  });
});
