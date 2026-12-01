import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  storeValues: {
    minutes_used: 0,
    last_synced_at: null,
  } as Record<string, unknown>,
  createClient: vi.fn(),
  setSession: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  single: vi.fn(),
}));

vi.mock('electron-store', () => ({
  default: class {
    get(key: string, fallback: unknown): unknown {
      return mocks.storeValues[key] ?? fallback;
    }

    set(key: string, value: unknown): void {
      mocks.storeValues[key] = value;
    }
  },
}));

vi.mock('electron', () => ({
  BrowserWindow: class {},
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

import { getUsageState, setUserContext, syncFromSupabase } from './usageTimer';

describe('usage timer Supabase synchronization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PULSESCRIBE_SUPABASE_URL = 'https://test.supabase.co';
    process.env.PULSESCRIBE_SUPABASE_ANON_KEY = 'test-anon-key';
    mocks.storeValues.minutes_used = 0;
    mocks.storeValues.last_synced_at = null;
    mocks.setSession.mockResolvedValue({
      data: { session: { refresh_token: 'rotated-refresh-token' } },
      error: null,
    });
    mocks.single.mockResolvedValue({
      data: { deepgram_free_minutes_used: 47 },
      error: null,
    });
    mocks.eq.mockReturnValue({ single: mocks.single });
    mocks.select.mockReturnValue({ eq: mocks.eq });
    mocks.from.mockReturnValue({ select: mocks.select });
    mocks.createClient.mockReturnValue({
      auth: { setSession: mocks.setSession },
      from: mocks.from,
    });
    setUserContext('123e4567-e89b-12d3-a456-426614174000', 'FREE', 'stored-refresh-token');
  });

  it('uses the refresh token and replaces the local usage cache with server usage', async () => {
    await syncFromSupabase('access-token', null);

    expect(mocks.setSession).toHaveBeenCalledWith({
      access_token: 'access-token',
      refresh_token: 'stored-refresh-token',
    });
    expect(mocks.from).toHaveBeenCalledWith('profiles');
    expect(getUsageState().minutesUsed).toBe(47);
  });
});
