/**
 * PulseScribe — Main Process
 *
 * Responsibilities:
 *  - Frameless always-on-top side-panel window, snapped to the right edge.
 *  - Custom protocol ("scribeglide://") deep-link handshake for Supabase auth.
 *  - Hidden BrowserWindow used to harvest desktop system audio via desktopCapturer
 *    (desktopCapturer itself is renderer-only, so we drive it from a hidden
 *    renderer frame and relay the resulting MediaStream tracks over IPC-adjacent
 *    channels — the actual mixing happens in that hidden frame's renderer script).
 *  - Desktop screenshot snapshot handler for Pro multimodal chat.
 *  - Secure local storage of the BYOK API key (Free tier) using Electron's
 *    `safeStorage` so the key is encrypted at rest with the OS keychain.
 *  - A lightweight encrypted on-disk session cache so Plus/Pro users do not
 *    have to re-authenticate every launch.
 *
 * NOTE ON SECRETS: This file never embeds a Deepgram, Slack, or Supabase
 * *service* key. The Supabase anon/public key is safe to ship (it is
 * designed to be public and is constrained by Row Level Security). The
 * Deepgram key used here is the user's own BYOK-style key configured per
 * environment variable for local/dev builds — see README "Production
 * Hardening" note about proxying Deepgram through a token-broker Edge
 * Function for a real production release.
 */

import {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  desktopCapturer,
  safeStorage,
  shell,
} from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import {
  IPC_CHANNELS,
  type AuthSessionPayload,
  type LocalApiKeyConfig,
  type SupabaseProfileRow,
  type DeepgramResponse,
  type TranscriptSegment,
  type SnapshotResult,
  type IpcResult,
  type UserTier,
  type UsageState,
} from '../shared/types';
import {
  startTimer,
  stopTimer,
  getUsageState,
  syncFromSupabase,
  syncToSupabase,
  setUserContext,
} from './usageTimer';

declare const __PULSESCRIBE_SUPABASE_URL__: string;
declare const __PULSESCRIBE_SUPABASE_ANON_KEY__: string;
declare const __PULSESCRIBE_SUPABASE_FUNCTIONS_URL__: string;

// ---------------------------------------------------------------------------
// Constants & Environment
// ---------------------------------------------------------------------------

const PROTOCOL_SCHEME = 'scribeglide';
const WINDOW_WIDTH = 420;
const WINDOW_HEIGHT = 800;
const IS_DEV = process.env.NODE_ENV === 'development';

const SUPABASE_URL =
  __PULSESCRIBE_SUPABASE_URL__ || process.env.PULSESCRIBE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY =
  __PULSESCRIBE_SUPABASE_ANON_KEY__ || process.env.PULSESCRIBE_SUPABASE_ANON_KEY || '';
const SUPABASE_FUNCTIONS_URL =
  __PULSESCRIBE_SUPABASE_FUNCTIONS_URL__ ||
  process.env.PULSESCRIBE_SUPABASE_FUNCTIONS_URL ||
  '';
// DEEPGRAM_API_KEY is intentionally NOT read here anymore.
// main.ts now calls the get-deepgram-token Edge Function to obtain a short-
// lived temporary key before each WebSocket session. The master key stays
// server-side and never appears in the distributed binary.
// For local dev without a deployed Edge Function, set
// PULSESCRIBE_DEEPGRAM_API_KEY as a fallback (dev only, never ship this).
const DEEPGRAM_DEV_FALLBACK_KEY = process.env.PULSESCRIBE_DEEPGRAM_API_KEY ?? '';

const USER_DATA_DIR = app.getPath('userData');
const SESSION_CACHE_PATH = path.join(USER_DATA_DIR, 'session.cache.enc');
const LOCAL_API_KEY_PATH = path.join(USER_DATA_DIR, 'byok.key.enc');

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

let mainWindow: BrowserWindow | null = null;
let audioHarvestWindow: BrowserWindow | null = null;
let supabaseClient: SupabaseClient | null = null;
let deepgramSocket: WebSocket | null = null;
let pendingDeepLinkUrl: string | null = null;

// ---------------------------------------------------------------------------
// Single-instance lock (required for Windows deep-link argv parsing)
// ---------------------------------------------------------------------------

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    // On Windows/Linux, a second launch via protocol link arrives here as argv.
    const deepLinkArg = argv.find((arg) => arg.startsWith(`${PROTOCOL_SCHEME}://`));
    if (deepLinkArg) {
      handleDeepLink(deepLinkArg);
    }
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// ---------------------------------------------------------------------------
// Encrypted local persistence helpers
// ---------------------------------------------------------------------------

function writeEncryptedFile(filePath: string, plainText: string): IpcResult<null> {
  try {
    if (!safeStorage.isEncryptionAvailable()) {
      return {
        success: false,
        data: null,
        errorMessage:
          'OS-level encryption is unavailable on this machine. Cannot securely store secrets.',
      };
    }
    const encrypted = safeStorage.encryptString(plainText);
    fs.writeFileSync(filePath, encrypted);
    return { success: true, data: null, errorMessage: null };
  } catch (error) {
    return {
      success: false,
      data: null,
      errorMessage: error instanceof Error ? error.message : 'Unknown encryption error.',
    };
  }
}

function readEncryptedFile(filePath: string): IpcResult<string> {
  try {
    if (!fs.existsSync(filePath)) {
      return { success: false, data: null, errorMessage: 'No stored value found.' };
    }
    if (!safeStorage.isEncryptionAvailable()) {
      return {
        success: false,
        data: null,
        errorMessage: 'OS-level encryption is unavailable on this machine.',
      };
    }
    const buffer = fs.readFileSync(filePath);
    const decrypted = safeStorage.decryptString(buffer);
    return { success: true, data: decrypted, errorMessage: null };
  } catch (error) {
    return {
      success: false,
      data: null,
      errorMessage: error instanceof Error ? error.message : 'Unknown decryption error.',
    };
  }
}

function deleteEncryptedFile(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Non-fatal: file may already be gone, or permissions prevent deletion.
    // We intentionally swallow this since logout should never hard-crash the app.
  }
}

// ---------------------------------------------------------------------------
// Window creation
// ---------------------------------------------------------------------------

function createMainWindow(): void {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: screenWidth, height: screenHeight, x: screenX, y: screenY } =
    primaryDisplay.workArea;

  const xPosition = screenX + screenWidth - WINDOW_WIDTH;
  const yPosition = screenY + Math.round((screenHeight - WINDOW_HEIGHT) / 2);

  mainWindow = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    x: xPosition,
    y: yPosition,
    frame: false,
    transparent: false,
    backgroundColor: '#191919',
    alwaysOnTop: true,
    resizable: false,
    movable: true,
    fullscreenable: false,
    maximizable: false,
    minimizable: true,
    skipTaskbar: false,
    title: 'PulseScribe',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const rendererUrl = IS_DEV
    ? 'http://localhost:5173'
    : `file://${path.join(__dirname, '../renderer/index.html')}`;

  mainWindow.loadURL(rendererUrl).catch((error: Error) => {
    console.error('[main] Failed to load renderer URL:', error.message);
  });

  if (IS_DEV) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    closeDeepgramSocket();
    closeAudioHarvestWindow();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    // If a deep link arrived before the renderer was ready to receive it
    // (cold start via protocol activation), flush it now.
    if (pendingDeepLinkUrl) {
      handleDeepLink(pendingDeepLinkUrl);
      pendingDeepLinkUrl = null;
    }
    restoreCachedSessionIfPresent();
  });
}

/**
 * The hidden harvest window exists purely so we have a renderer-context
 * BrowserWindow whose webContents can call desktopCapturer.getSources via a
 * preload bridge and mix system audio. It is never shown to the user.
 */
function createAudioHarvestWindow(): void {
  if (audioHarvestWindow) return;

  audioHarvestWindow = new BrowserWindow({
    show: false,
    width: 1,
    height: 1,
    webPreferences: {
      preload: path.join(__dirname, '../preload/audioHarvestPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      offscreen: true,
    },
  });

  const harvestUrl = IS_DEV
    ? 'http://localhost:5173/audio-harvest.html'
    : `file://${path.join(__dirname, '../renderer/audio-harvest.html')}`;

  audioHarvestWindow.loadURL(harvestUrl).catch((error: Error) => {
    console.error('[main] Failed to load audio harvest window:', error.message);
  });
}

function closeAudioHarvestWindow(): void {
  if (audioHarvestWindow && !audioHarvestWindow.isDestroyed()) {
    audioHarvestWindow.close();
  }
  audioHarvestWindow = null;
}

// ---------------------------------------------------------------------------
// Custom protocol registration & deep link handling
// ---------------------------------------------------------------------------

function registerProtocolHandler(): void {
  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(PROTOCOL_SCHEME, process.execPath, [
        path.resolve(process.argv[1]),
      ]);
    }
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);
  }
}

// macOS fires 'open-url' for protocol activation while the app is running
// or as a launch event.
app.on('open-url', (event, url) => {
  event.preventDefault();
  if (mainWindow) {
    handleDeepLink(url);
  } else {
    pendingDeepLinkUrl = url;
  }
});

function handleDeepLink(deepLinkUrl: string): void {
  try {
    const parsedUrl = new URL(deepLinkUrl);
    if (parsedUrl.protocol !== `${PROTOCOL_SCHEME}:`) {
      console.warn('[main] Ignoring deep link with unexpected protocol:', parsedUrl.protocol);
      return;
    }

    if (parsedUrl.hostname === 'auth' || parsedUrl.pathname.includes('auth')) {
      const refreshToken = parsedUrl.searchParams.get('refresh_token');
      const accessToken = parsedUrl.searchParams.get('access_token');

      if (!refreshToken || !accessToken) {
        console.error('[main] Deep link auth payload missing required tokens.');
        sendAuthError('Login link was malformed. Please try signing in again.');
        return;
      }

      void completeSupabaseSessionExchange(accessToken, refreshToken);
    }
  } catch (error) {
    console.error('[main] Failed to parse deep link URL:', error);
    sendAuthError('Could not process the login link.');
  }
}

function sendAuthError(message: string): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(IPC_CHANNELS.AUTH_STATE_CHANGED, {
      success: false,
      data: null,
      errorMessage: message,
    } as IpcResult<AuthSessionPayload>);
  }
}

// ---------------------------------------------------------------------------
// Supabase session engine
// ---------------------------------------------------------------------------

function getSupabaseClient(): SupabaseClient {
  if (!supabaseClient) {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      throw new Error(
        'Supabase environment variables are not configured. Set PULSESCRIBE_SUPABASE_URL and PULSESCRIBE_SUPABASE_ANON_KEY.'
      );
    }
    supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return supabaseClient;
}

async function completeSupabaseSessionExchange(
  accessToken: string,
  refreshToken: string
): Promise<void> {
  try {
    const client = getSupabaseClient();

    const { data: sessionData, error: sessionError } = await client.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });

    if (sessionError || !sessionData.session || !sessionData.user) {
      console.error('[main] Supabase setSession failed:', sessionError?.message);
      sendAuthError(sessionError?.message ?? 'Failed to establish a Supabase session.');
      return;
    }

    const userId = sessionData.user.id;
    const userEmail = sessionData.user.email ?? '';

    const { data: profileRow, error: profileError } = await client
      .from('profiles')
      .select('id, tier, email, slack_webhook_url, created_at')
      .eq('id', userId)
      .single<SupabaseProfileRow>();

    if (profileError || !profileRow) {
      console.error('[main] Failed to fetch profile row:', profileError?.message);
      sendAuthError('Authenticated, but we could not load your account tier. Please retry.');
      return;
    }

    const authPayload: AuthSessionPayload = {
      accessToken: sessionData.session.access_token,
      refreshToken: sessionData.session.refresh_token,
      userId,
      email: userEmail,
      tier: profileRow.tier,
      slackWebhookUrl: profileRow.slack_webhook_url,
    };

    // ── Task 3: update user context in the usage timer and soft-sync ────────
    // setUserContext makes the timer aware of tier (FREE vs PLUS/PRO).
    // syncFromSupabase overwrites the local store with the server value so
    // deleting the local store file cannot reset the Free Tier counter.
    setUserContext(userId, profileRow.tier);
    void syncFromSupabase(sessionData.session.access_token, mainWindow);

    cacheSession(authPayload);
    broadcastAuthSuccess(authPayload);
  } catch (error) {
    console.error('[main] Unexpected error during session exchange:', error);
    sendAuthError(
      error instanceof Error ? error.message : 'Unexpected error during authentication.'
    );
  }
}

function cacheSession(payload: AuthSessionPayload): void {
  const result = writeEncryptedFile(SESSION_CACHE_PATH, JSON.stringify(payload));
  if (!result.success) {
    console.warn('[main] Could not cache session locally:', result.errorMessage);
  }
}

function restoreCachedSessionIfPresent(): void {
  const result = readEncryptedFile(SESSION_CACHE_PATH);
  if (!result.success || !result.data) {
    return;
  }

  try {
    const cachedPayload = JSON.parse(result.data) as AuthSessionPayload;
    void revalidateCachedSession(cachedPayload);
  } catch (error) {
    console.warn('[main] Cached session was corrupt, discarding.', error);
    deleteEncryptedFile(SESSION_CACHE_PATH);
  }
}

async function revalidateCachedSession(cachedPayload: AuthSessionPayload): Promise<void> {
  try {
    const client = getSupabaseClient();
    const { data: sessionData, error } = await client.auth.setSession({
      access_token: cachedPayload.accessToken,
      refresh_token: cachedPayload.refreshToken,
    });

    if (error || !sessionData.session) {
      console.warn('[main] Cached session expired or invalid, clearing cache.');
      deleteEncryptedFile(SESSION_CACHE_PATH);
      return;
    }

    const { data: profileRow, error: profileError } = await client
      .from('profiles')
      .select('id, tier, email, slack_webhook_url, created_at')
      .eq('id', cachedPayload.userId)
      .single<SupabaseProfileRow>();

    if (profileError || !profileRow) {
      console.warn('[main] Could not refresh profile tier from cache.');
      return;
    }

    const refreshedPayload: AuthSessionPayload = {
      accessToken: sessionData.session.access_token,
      refreshToken: sessionData.session.refresh_token,
      userId: cachedPayload.userId,
      email: cachedPayload.email,
      tier: profileRow.tier,
      slackWebhookUrl: profileRow.slack_webhook_url,
    };

    cacheSession(refreshedPayload);
    broadcastAuthSuccess(refreshedPayload);
  } catch (error) {
    console.warn('[main] Failed to revalidate cached session:', error);
  }
}

function broadcastAuthSuccess(payload: AuthSessionPayload): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(IPC_CHANNELS.AUTH_STATE_CHANGED, {
      success: true,
      data: payload,
      errorMessage: null,
    } as IpcResult<AuthSessionPayload>);
  }
}

// ---------------------------------------------------------------------------
// Deepgram WebSocket transcription engine
// ---------------------------------------------------------------------------

function buildDeepgramUrl(tier: UserTier): string {
  const baseUrl = 'wss://api.deepgram.com/v1/listen';
  const params = new URLSearchParams({
    model: 'nova-2',
    encoding: 'linear16',
    sample_rate: '16000',
    channels: '1',
    interim_results: 'true',
    punctuate: 'true',
    smart_format: 'true',
  });

  if (tier === 'PRO') {
    params.append('diarize', 'true');
  }

  return `${baseUrl}?${params.toString()}`;
}

/**
 * Fetch a short-lived Deepgram temporary key from the token-broker Edge
 * Function. Falls back to the local dev key if the Edge Function URL is not
 * configured (local development without a deployed Supabase project).
 */
async function fetchDeepgramTemporaryKey(accessToken: string | null): Promise<IpcResult<string>> {
  // Dev fallback: if no Edge Function URL configured, use the local env key.
  if (!SUPABASE_FUNCTIONS_URL) {
    if (!DEEPGRAM_DEV_FALLBACK_KEY) {
      return {
        success: false,
        data: null,
        errorMessage:
          'Transcription not configured. Set PULSESCRIBE_SUPABASE_FUNCTIONS_URL (or PULSESCRIBE_DEEPGRAM_API_KEY for local dev).',
      };
    }
    console.warn('[main] Using local DEEPGRAM dev fallback key — do not ship this build.');
    return { success: true, data: DEEPGRAM_DEV_FALLBACK_KEY, errorMessage: null };
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
    };
    if (accessToken) {
      headers['Authorization'] = `Bearer ${accessToken}`;
    }

    const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/get-deepgram-token`, {
      method: 'POST',
      headers,
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => 'Unknown error');
      return {
        success: false,
        data: null,
        errorMessage: `Token broker error (${response.status}): ${errorBody}`,
      };
    }

    const data = await response.json() as { temporaryKey: string; expiresAt: string };
    if (!data.temporaryKey) {
      return { success: false, data: null, errorMessage: 'Token broker returned no key.' };
    }

    return { success: true, data: data.temporaryKey, errorMessage: null };
  } catch (error) {
    return {
      success: false,
      data: null,
      errorMessage: error instanceof Error ? error.message : 'Failed to fetch Deepgram token.',
    };
  }
}

async function openDeepgramSocket(tier: UserTier, accessToken: string | null): Promise<IpcResult<null>> {
  if (deepgramSocket && deepgramSocket.readyState === WebSocket.OPEN) {
    return { success: true, data: null, errorMessage: null };
  }

  const tokenResult = await fetchDeepgramTemporaryKey(accessToken);
  if (!tokenResult.success || !tokenResult.data) {
    return { success: false, data: null, errorMessage: tokenResult.errorMessage };
  }

  const resolvedKey = tokenResult.data;

  try {
    deepgramSocket = new WebSocket(buildDeepgramUrl(tier), {
      headers: {
        Authorization: `Token ${resolvedKey}`,
      },
    });

    deepgramSocket.on('open', () => {
      console.log('[main] Deepgram WebSocket connection established.');
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.CAPTURE_STATE_CHANGED, {
          isCapturing: true,
          hasSystemAudio: true,
          hasMicAudio: true,
          startedAtMs: Date.now(),
        });
      }
    });

    deepgramSocket.on('message', (rawMessage: WebSocket.RawData) => {
      try {
        const parsed = JSON.parse(rawMessage.toString()) as DeepgramResponse;
        const segment = mapDeepgramResponseToSegment(parsed, tier);
        if (segment && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.TRANSCRIPT_CHUNK, segment);
        }
      } catch (parseError) {
        console.error('[main] Failed to parse Deepgram message:', parseError);
      }
    });

    deepgramSocket.on('error', (socketError: Error) => {
      console.error('[main] Deepgram WebSocket error:', socketError.message);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.CAPTURE_STATE_CHANGED, {
          isCapturing: false,
          hasSystemAudio: false,
          hasMicAudio: false,
          startedAtMs: null,
        });
      }
    });

    deepgramSocket.on('close', (code: number, reason: Buffer) => {
      console.log('[main] Deepgram WebSocket closed:', code, reason.toString());
      deepgramSocket = null;
    });

    return { success: true, data: null, errorMessage: null };
  } catch (error) {
    return {
      success: false,
      data: null,
      errorMessage: error instanceof Error ? error.message : 'Failed to open Deepgram socket.',
    };
  }
}

function mapDeepgramResponseToSegment(
  response: DeepgramResponse,
  tier: UserTier
): TranscriptSegment | null {
  const alternative = response.channel?.alternatives?.[0];
  if (!alternative || !alternative.transcript || alternative.transcript.trim().length === 0) {
    return null;
  }

  const firstWord = alternative.words?.[0];
  const hasSpeakerInfo = tier === 'PRO' && firstWord?.speaker !== undefined;
  const speakerIndex = hasSpeakerInfo ? (firstWord?.speaker ?? null) : null;

  // channel_index[0] === 0 is conventionally the mixed/system feed in our
  // dual-channel setup; channel_index[0] === 1 is the isolated mic feed.
  const isMicChannel = response.channel_index?.[0] === 1;

  let speakerLabel: string;
  if (tier === 'PRO' && speakerIndex !== null) {
    speakerLabel = isMicChannel ? 'Me' : `Speaker ${speakerIndex + 1}`;
  } else {
    speakerLabel = isMicChannel ? 'Me' : 'Meeting';
  }

  return {
    id: `${response.start}-${response.channel_index?.[0] ?? 0}-${Date.now()}`,
    speaker: speakerLabel,
    speakerIndex,
    text: alternative.transcript,
    isFinal: response.is_final ?? false,
    timestampMs: Math.round((response.start ?? 0) * 1000),
    confidence: alternative.confidence ?? 0,
  };
}

function sendAudioChunkToDeepgram(audioBuffer: ArrayBuffer): IpcResult<null> {
  if (!deepgramSocket || deepgramSocket.readyState !== WebSocket.OPEN) {
    return {
      success: false,
      data: null,
      errorMessage: 'Deepgram socket is not open. Capture may not have started correctly.',
    };
  }
  try {
    deepgramSocket.send(Buffer.from(audioBuffer));
    return { success: true, data: null, errorMessage: null };
  } catch (error) {
    return {
      success: false,
      data: null,
      errorMessage: error instanceof Error ? error.message : 'Failed to send audio chunk.',
    };
  }
}

function closeDeepgramSocket(): void {
  if (deepgramSocket) {
    try {
      if (deepgramSocket.readyState === WebSocket.OPEN) {
        deepgramSocket.send(JSON.stringify({ type: 'CloseStream' }));
      }
      deepgramSocket.close();
    } catch (error) {
      console.warn('[main] Error while closing Deepgram socket:', error);
    } finally {
      deepgramSocket = null;
    }
  }
}

// ---------------------------------------------------------------------------
// IPC Handlers
// ---------------------------------------------------------------------------

ipcMain.handle(
  IPC_CHANNELS.START_CAPTURE,
  async (_event, tier: UserTier, accessToken: string | null = null) => {
    // ── Task 3: Block FREE-tier users who have hit 120-minute limit ─────────
    const usage = getUsageState();
    if (tier === 'FREE' && usage.isLimitReached) {
      return {
        success: false,
        data: null,
        errorMessage: `Free Tier limit reached (${usage.limitMinutes} minutes). Upgrade to continue.`,
      } as IpcResult<null>;
    }

    createAudioHarvestWindow();
    const openResult = await openDeepgramSocket(tier, accessToken);

    // Start the usage timer only if the WebSocket opened successfully
    if (openResult.success) {
      startTimer(mainWindow);
    }

    return openResult;
  }
);

ipcMain.handle(IPC_CHANNELS.STOP_CAPTURE, async (_event, accessToken?: string) => {
  closeDeepgramSocket();
  closeAudioHarvestWindow();

  // ── Task 3: Stop timer and soft-sync to Supabase ────────────────────────
  stopTimer(mainWindow);
  if (accessToken) {
    void syncToSupabase(accessToken);
  }

  const result: IpcResult<null> = { success: true, data: null, errorMessage: null };
  return result;
});

ipcMain.on('capture:audio-chunk', (_event, audioBuffer: ArrayBuffer) => {
  sendAudioChunkToDeepgram(audioBuffer);
});

ipcMain.handle(
  IPC_CHANNELS.SAVE_LOCAL_API_KEY,
  async (_event, config: LocalApiKeyConfig): Promise<IpcResult<null>> => {
    if (!config.apiKey || config.apiKey.trim().length === 0) {
      return { success: false, data: null, errorMessage: 'API key cannot be empty.' };
    }
    return writeEncryptedFile(LOCAL_API_KEY_PATH, JSON.stringify(config));
  }
);

ipcMain.handle(
  IPC_CHANNELS.GET_LOCAL_API_KEY,
  async (): Promise<IpcResult<LocalApiKeyConfig>> => {
    const result = readEncryptedFile(LOCAL_API_KEY_PATH);
    if (!result.success || !result.data) {
      return { success: false, data: null, errorMessage: result.errorMessage };
    }
    try {
      const parsedConfig = JSON.parse(result.data) as LocalApiKeyConfig;
      return { success: true, data: parsedConfig, errorMessage: null };
    } catch (_parseError) {
      return {
        success: false,
        data: null,
        errorMessage: 'Stored API key was corrupted and could not be read.',
      };
    }
  }
);

ipcMain.handle(IPC_CHANNELS.TRIGGER_LOGIN_STREAM, async (): Promise<IpcResult<null>> => {
  if (!SUPABASE_URL) {
    return {
      success: false,
      data: null,
      errorMessage: 'Supabase URL is not configured.',
    };
  }
  try {
    const loginUrl = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(
      `${PROTOCOL_SCHEME}://auth`
    )}`;
    await shell.openExternal(loginUrl);
    return { success: true, data: null, errorMessage: null };
  } catch (error) {
    return {
      success: false,
      data: null,
      errorMessage: error instanceof Error ? error.message : 'Failed to open login window.',
    };
  }
});

ipcMain.handle(
  IPC_CHANNELS.OPEN_RAZORPAY_CHECKOUT,
  async (_event, checkoutUrl: unknown): Promise<IpcResult<null>> => {
    if (typeof checkoutUrl !== 'string') {
      return { success: false, data: null, errorMessage: 'Invalid checkout URL.' };
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(checkoutUrl);
    } catch {
      return { success: false, data: null, errorMessage: 'Invalid checkout URL.' };
    }

    if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'rzp.io') {
      return { success: false, data: null, errorMessage: 'Untrusted checkout URL.' };
    }

    try {
      await shell.openExternal(parsedUrl.toString());
      return { success: true, data: null, errorMessage: null };
    } catch (error) {
      return {
        success: false,
        data: null,
        errorMessage: error instanceof Error ? error.message : 'Could not open checkout.',
      };
    }
  }
);

ipcMain.handle(IPC_CHANNELS.LOGOUT, async (): Promise<IpcResult<null>> => {
  deleteEncryptedFile(SESSION_CACHE_PATH);
  if (supabaseClient) {
    try {
      await supabaseClient.auth.signOut();
    } catch (error) {
      console.warn('[main] Error signing out of Supabase client:', error);
    }
  }
  return { success: true, data: null, errorMessage: null };
});

ipcMain.handle(
  IPC_CHANNELS.VALIDATE_TOKEN,
  async (): Promise<IpcResult<boolean>> => {
    const cacheResult = readEncryptedFile(SESSION_CACHE_PATH);
    if (!cacheResult.success || !cacheResult.data) {
      return { success: true, data: false, errorMessage: null };
    }
    try {
      const payload = JSON.parse(cacheResult.data) as AuthSessionPayload;
      const client = getSupabaseClient();
      const { data, error } = await client.auth.setSession({
        access_token: payload.accessToken,
        refresh_token: payload.refreshToken,
      });
      const isValid = !error && !!data.session;
      return { success: true, data: isValid, errorMessage: null };
    } catch (error) {
      return {
        success: false,
        data: false,
        errorMessage: error instanceof Error ? error.message : 'Token validation failed.',
      };
    }
  }
);

ipcMain.handle(
  IPC_CHANNELS.CAPTURE_DESKTOP_SNAPSHOT,
  async (): Promise<SnapshotResult> => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1920, height: 1080 },
      });

      const primarySource = sources.find((source) => source.id.startsWith('screen:0')) ?? sources[0];

      if (!primarySource) {
        return {
          success: false,
          dataUrl: null,
          errorMessage: 'No screen sources were available to capture.',
        };
      }

      const dataUrl = primarySource.thumbnail.toDataURL();

      return { success: true, dataUrl, errorMessage: null };
    } catch (error) {
      return {
        success: false,
        dataUrl: null,
        errorMessage:
          error instanceof Error ? error.message : 'Unknown error capturing desktop snapshot.',
      };
    }
  }
);

ipcMain.handle(
  IPC_CHANNELS.EXPORT_MARKDOWN,
  async (_event, fileName: string, markdownContent: string): Promise<IpcResult<string>> => {
    try {
      const exportsDir = path.join(app.getPath('documents'), 'PulseScribe Exports');
      if (!fs.existsSync(exportsDir)) {
        fs.mkdirSync(exportsDir, { recursive: true });
      }
      const sanitizedFileName = fileName.replace(/[^a-z0-9_\- ]/gi, '_');
      const fullPath = path.join(exportsDir, `${sanitizedFileName}.md`);
      fs.writeFileSync(fullPath, markdownContent, 'utf-8');
      return { success: true, data: fullPath, errorMessage: null };
    } catch (error) {
      return {
        success: false,
        data: null,
        errorMessage: error instanceof Error ? error.message : 'Failed to export markdown file.',
      };
    }
  }
);

ipcMain.on(IPC_CHANNELS.WINDOW_MINIMIZE, () => {
  mainWindow?.minimize();
});

ipcMain.on(IPC_CHANNELS.WINDOW_CLOSE, () => {
  mainWindow?.close();
});

// ── Task 3: Usage timer IPC handlers ────────────────────────────────────────

/**
 * Renderer requests current usage state (minutes used, limit, isLimitReached).
 * Called on mount of UsageTimer hook and after every MINUTES_TICK broadcast.
 */
ipcMain.handle(IPC_CHANNELS.GET_MINUTES_USED, (): UsageState => {
  return getUsageState();
});

/**
 * Renderer manually triggers a timer start (e.g. when the recording button
 * is pressed but the IPC start-capture call is handled separately).
 * In practice, START_CAPTURE already calls startTimer — this handler exists
 * for scenarios where the renderer needs to start the visual countdown without
 * opening a new capture session (e.g. resuming a paused session).
 */
ipcMain.handle(
  IPC_CHANNELS.MEETING_START_TIMER,
  (_event, _tier: UserTier): UsageState => {
    startTimer(mainWindow);
    return getUsageState();
  }
);

/**
 * Renderer triggers a timer stop + Supabase sync.
 * Also called from STOP_CAPTURE — this handler is the standalone variant
 * for cases where capture was stopped externally (e.g. system audio lost).
 */
ipcMain.handle(
  IPC_CHANNELS.MEETING_STOP_TIMER,
  async (_event, accessToken?: string): Promise<UsageState> => {
    stopTimer(mainWindow);
    if (accessToken) {
      await syncToSupabase(accessToken);
    }
    return getUsageState();
  }
);

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

app.whenReady().then(() => {
  registerProtocolHandler();

  // Windows/Linux cold-start via protocol: argv contains the deep link.
  const argvDeepLink = process.argv.find((arg) => arg.startsWith(`${PROTOCOL_SCHEME}://`));
  if (argvDeepLink) {
    pendingDeepLinkUrl = argvDeepLink;
  }

  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  closeDeepgramSocket();
  closeAudioHarvestWindow();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  closeDeepgramSocket();
  closeAudioHarvestWindow();
});

// Security hardening: deny any attempt to open new windows or navigate
// away from the app's own bundled origin.
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (navigationEvent, navigationUrl) => {
    const isDevServer = IS_DEV && navigationUrl.startsWith('http://localhost:5173');
    const isFileProtocol = navigationUrl.startsWith('file://');
    if (!isDevServer && !isFileProtocol) {
      navigationEvent.preventDefault();
      void shell.openExternal(navigationUrl);
    }
  });
});
