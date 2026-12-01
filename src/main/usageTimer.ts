/**
 * PulseScribe — Free Tier Usage Timer  (Task 3)
 *
 * Tracks the 120-minute Free Tier limit in electron-store for responsive UI.
 * The metered Deepgram proxy owns the authoritative server-side counter.
 *
 * Supabase sync strategy:
 *  - Read server-metered usage on app init and after a recording ends.
 *  - Never write usage from the client; only the authenticated proxy may
 *    update the server-side counter.
 *
 * Design notes:
 *  - Only FREE tier users are subject to the 120-minute cap.
 *    PLUS and PRO users: the timer tracks but never enforces the limit.
 *  - The local display timer counts wall-clock minutes; the proxy meters the
 *    server-side allowance against the WebSocket session duration.
 *  - electron-store encrypts the store on macOS/Windows via safeStorage;
 *    on Linux it uses a plain JSON file in userData.
 */

import Store from 'electron-store';
import { BrowserWindow } from 'electron';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { IPC_CHANNELS, type UsageState, type UserTier } from '../shared/types';

declare const __PULSESCRIBE_SUPABASE_URL__: string;
declare const __PULSESCRIBE_SUPABASE_ANON_KEY__: string;

// ── Constants ────────────────────────────────────────────────────────────────
export const FREE_TIER_LIMIT_MINUTES = 120;
const TICK_INTERVAL_MS = 60_000; // 1 minute per tick

// ── Store schema ─────────────────────────────────────────────────────────────
interface StoreSchema {
  minutes_used: number;
  last_synced_at: string | null;
}

// ── Module-level state ────────────────────────────────────────────────────────
const store = new Store<StoreSchema>({
  name: 'usage',
  defaults: {
    minutes_used: 0,
    last_synced_at: null,
  },
  // Encrypt the store so it can't be trivially edited with a text editor.
  // electron-store uses safeStorage under the hood when encryptionKey is set.
  encryptionKey: 'ps-usage-v1',
});

let tickInterval: ReturnType<typeof setInterval> | null = null;
let isTimerRunning = false;
let supabaseClient: SupabaseClient | null = null;
let currentUserId: string | null = null;
let currentRefreshToken: string | null = null;
let currentTier: UserTier = 'FREE';

// ── Supabase client (lazy) ─────────────────────────────────────────────────
function getSupabase(): SupabaseClient | null {
  const url =
    (typeof __PULSESCRIBE_SUPABASE_URL__ === 'undefined'
      ? ''
      : __PULSESCRIBE_SUPABASE_URL__) || process.env.PULSESCRIBE_SUPABASE_URL;
  const key =
    (typeof __PULSESCRIBE_SUPABASE_ANON_KEY__ === 'undefined'
      ? ''
      : __PULSESCRIBE_SUPABASE_ANON_KEY__) || process.env.PULSESCRIBE_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  if (!supabaseClient) {
    supabaseClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return supabaseClient;
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function getMinutesUsed(): number {
  return store.get('minutes_used', 0);
}

function setMinutesUsed(value: number): void {
  store.set('minutes_used', Math.max(0, Math.floor(value)));
}

function buildUsageState(): UsageState {
  const minutesUsed = getMinutesUsed();
  return {
    minutesUsed,
    limitMinutes: FREE_TIER_LIMIT_MINUTES,
    isLimitReached: currentTier === 'FREE' && minutesUsed >= FREE_TIER_LIMIT_MINUTES,
    isTimerRunning,
  };
}

function broadcastState(win: BrowserWindow | null): void {
  if (win && !win.isDestroyed()) {
    const state = buildUsageState();
    win.webContents.send(IPC_CHANNELS.MINUTES_TICK, state);
    if (state.isLimitReached) {
      win.webContents.send(IPC_CHANNELS.LIMIT_REACHED, state);
    }
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Set the authenticated user context so the timer can soft-sync.
 * Called from main.ts after a successful Supabase session exchange.
 */
export function setUserContext(
  userId: string | null,
  tier: UserTier,
  refreshToken: string | null = null
): void {
  currentUserId = userId;
  currentTier = tier;
  currentRefreshToken = refreshToken;
}

/**
 * On app init or after login: fetch the server-side metered minutes and
 * overwrite the local display cache. The server is authoritative, so removing
 * or editing the local store cannot restore free transcription time.
 */
export async function syncFromSupabase(
  accessToken: string,
  win: BrowserWindow | null
): Promise<void> {
  if (!currentUserId || !currentRefreshToken) return;
  const client = getSupabase();
  if (!client) return;

  try {
    const { data: sessionData, error: sessionError } = await client.auth.setSession({
      access_token: accessToken,
      refresh_token: currentRefreshToken,
    });
    if (sessionError || !sessionData.session) {
      console.warn(
        '[usageTimer] Could not establish Supabase session for usage sync:',
        sessionError?.message ?? 'No session returned.'
      );
      return;
    }
    currentRefreshToken = sessionData.session.refresh_token;

    const { data, error } = await client
      .from('profiles')
      .select('deepgram_free_minutes_used')
      .eq('id', currentUserId)
      .single<{ deepgram_free_minutes_used: number | null }>();

    if (error || data === null) {
      console.warn('[usageTimer] Could not fetch server minutes_used:', error?.message);
      return;
    }

    const serverMinutes = data.deepgram_free_minutes_used ?? 0;
    const localMinutes = getMinutesUsed();

    setMinutesUsed(serverMinutes);
    store.set('last_synced_at', new Date().toISOString());

    console.log(
      `[usageTimer] Synced server-metered usage: server=${serverMinutes} local=${localMinutes}`
    );

    broadcastState(win);
  } catch (err) {
    console.warn('[usageTimer] Supabase sync error (init):', err);
  }
}

/**
 * After meeting ends: refresh the server-authoritative usage counter.
 */
export async function syncToSupabase(accessToken: string): Promise<void> {
  await syncFromSupabase(accessToken, null);
}

/**
 * Start the 60-second tick timer.
 * Called when the user presses Start Recording.
 * No-op if already running or if the FREE tier limit is already reached.
 */
export function startTimer(win: BrowserWindow | null): void {
  if (isTimerRunning) return;

  // Don't start timer if limit already reached for FREE users
  if (currentTier === 'FREE' && getMinutesUsed() >= FREE_TIER_LIMIT_MINUTES) {
    broadcastState(win);
    return;
  }

  isTimerRunning = true;
  broadcastState(win);

  tickInterval = setInterval(() => {
    const current = getMinutesUsed();
    const next = current + 1;
    setMinutesUsed(next);

    console.log(`[usageTimer] Tick: ${next} minutes used (limit: ${FREE_TIER_LIMIT_MINUTES})`);

    broadcastState(win);

    // Auto-stop the timer if FREE tier limit is reached
    if (currentTier === 'FREE' && next >= FREE_TIER_LIMIT_MINUTES) {
      stopTimer(win);
    }
  }, TICK_INTERVAL_MS);
}

/**
 * Stop the tick timer.
 * Called when the user stops recording, or when the limit is reached.
 * Returns the locally displayed minutes; only the proxy updates server usage.
 */
export function stopTimer(win: BrowserWindow | null): number {
  if (tickInterval) {
    clearInterval(tickInterval);
    tickInterval = null;
  }
  isTimerRunning = false;
  broadcastState(win);
  return getMinutesUsed();
}

export function markFreeLimitReached(win: BrowserWindow | null): void {
  if (currentTier !== 'FREE') return;
  setMinutesUsed(FREE_TIER_LIMIT_MINUTES);
  stopTimer(win);
}

/**
 * Get the current usage state snapshot (for IPC GET handler).
 */
export function getUsageState(): UsageState {
  return buildUsageState();
}

/**
 * Reset the local store (only for dev/testing — never exposed via IPC).
 */
export function _devResetTimer(): void {
  if (process.env.NODE_ENV !== 'development') return;
  stopTimer(null);
  setMinutesUsed(0);
  console.log('[usageTimer] DEV: timer reset to 0');
}
