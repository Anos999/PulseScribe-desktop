/**
 * PulseScribe — Free Tier Usage Timer  (Task 3)
 *
 * Implements the 120-minute local Free Tier limit using electron-store as the
 * local persistent store. On every meeting session start, a setInterval fires
 * every 60 seconds and increments `minutes_used` in the store.
 *
 * Supabase soft-sync strategy:
 *  - On app init: fetch `free_minutes_used` from the `profiles` row and
 *    overwrite the local store value. This prevents the user from resetting
 *    their counter by deleting the local store file.
 *  - After meeting ends: push the final `minutes_used` back to Supabase.
 *    This is a best-effort write — if it fails (offline), we log and move on.
 *    The local store value is always the authoritative source during a session.
 *
 * Design notes:
 *  - Only FREE tier users are subject to the 120-minute cap.
 *    PLUS and PRO users: the timer tracks but never enforces the limit.
 *  - The timer is wall-clock minutes (1 tick = 60 real seconds), not audio
 *    seconds. This is forgiving of brief interruptions.
 *  - electron-store encrypts the store on macOS/Windows via safeStorage;
 *    on Linux it uses a plain JSON file in userData.
 */

import Store from 'electron-store';
import { BrowserWindow } from 'electron';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { IPC_CHANNELS, type UsageState, type UserTier } from '../shared/types';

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
let currentTier: UserTier = 'FREE';

// ── Supabase client (lazy) ─────────────────────────────────────────────────
function getSupabase(): SupabaseClient | null {
  const url = process.env.PULSESCRIBE_SUPABASE_URL;
  const key = process.env.PULSESCRIBE_SUPABASE_ANON_KEY;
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
export function setUserContext(userId: string, tier: UserTier): void {
  currentUserId = userId;
  currentTier = tier;
}

/**
 * On app init or after login: fetch the server-side minutes_used and
 * overwrite the local store. Prevents local file deletion as a reset exploit.
 * If the server value is HIGHER (e.g. the user moved to a new machine), we
 * keep the server value. If it's lower (impossible in normal flow), we keep
 * the local value to be safe.
 */
export async function syncFromSupabase(
  accessToken: string,
  win: BrowserWindow | null
): Promise<void> {
  if (!currentUserId) return;
  const client = getSupabase();
  if (!client) return;

  try {
    await client.auth.setSession({ access_token: accessToken, refresh_token: '' });
    const { data, error } = await client
      .from('profiles')
      .select('free_minutes_used')
      .eq('id', currentUserId)
      .single<{ free_minutes_used: number | null }>();

    if (error || data === null) {
      console.warn('[usageTimer] Could not fetch server minutes_used:', error?.message);
      return;
    }

    const serverMinutes = data.free_minutes_used ?? 0;
    const localMinutes = getMinutesUsed();

    // Trust the higher value — server wins unless local is somehow ahead
    const authoritative = Math.max(serverMinutes, localMinutes);
    setMinutesUsed(authoritative);
    store.set('last_synced_at', new Date().toISOString());

    console.log(
      `[usageTimer] Synced from Supabase: server=${serverMinutes} local=${localMinutes} → using ${authoritative}`
    );

    broadcastState(win);
  } catch (err) {
    console.warn('[usageTimer] Supabase sync error (init):', err);
  }
}

/**
 * After meeting ends: push the current local minutes_used to Supabase.
 * Best-effort — if offline or the write fails we log but do not throw.
 */
export async function syncToSupabase(accessToken: string): Promise<void> {
  if (!currentUserId) return;
  const client = getSupabase();
  if (!client) return;

  const minutesUsed = getMinutesUsed();

  try {
    await client.auth.setSession({ access_token: accessToken, refresh_token: '' });
    const { error } = await client
      .from('profiles')
      .update({
        free_minutes_used: minutesUsed,
        updated_at: new Date().toISOString(),
      })
      .eq('id', currentUserId);

    if (error) {
      console.warn('[usageTimer] Failed to push minutes to Supabase:', error.message);
      return;
    }

    store.set('last_synced_at', new Date().toISOString());
    console.log(`[usageTimer] Pushed ${minutesUsed} minutes to Supabase for user ${currentUserId}`);
  } catch (err) {
    console.warn('[usageTimer] Supabase push error (end-of-meeting):', err);
  }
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
 * Returns the final minutes_used for the caller to sync to Supabase.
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
