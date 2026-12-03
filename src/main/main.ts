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
 * service key. The Supabase anon/public key is safe to ship because it is
 * designed to be public and constrained by Row Level Security. Transcription
 * uses the authenticated, metered Deepgram proxy; its provider key stays on
 * the server.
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
  markFreeLimitReached,
  getUsageState,
  syncFromSupabase,
  syncToSupabase,
  setUserContext,
} from './usageTimer';
import {
  createAuthCodeChallenge,
  createAuthCodeVerifier,
  isValidAuthCodeVerifier,
  isValidAuthHandoffCode,
} from './authHandoff';

declare const __PULSESCRIBE_SUPABASE_URL__: string;
declare const __PULSESCRIBE_SUPABASE_ANON_KEY__: string;
declare const __PULSESCRIBE_DEEPGRAM_PROXY_URL__: string;
declare const __PULSESCRIBE_AUTH_BASE_URL__: string;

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
const DEEPGRAM_PROXY_URL =
  __PULSESCRIBE_DEEPGRAM_PROXY_URL__ ||
  process.env.PULSESCRIBE_DEEPGRAM_PROXY_URL ||
  '';
const AUTH_BASE_URL =
  process.env.PULSESCRIBE_AUTH_BASE_URL ||
  __PULSESCRIBE_AUTH_BASE_URL__ ||
  (IS_DEV ? 'http://localhost:3000' : 'https://pulsescribe-web-git-main-anos999.vercel.app');
const AUTH_HANDOFF_TTL_MS = 5 * 60 * 1000;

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
let pendingAuthHandoff: { verifier: string; expiresAt: number } | null = null;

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

    if (parsedUrl.hostname === 'auth') {
      const code = parsedUrl.searchParams.get('code');
      const pendingHandoff = pendingAuthHandoff;

      if (!isValidAuthHandoffCode(code)) {
        console.error('[main] Deep link auth payload is missing a valid one-time code.');
        sendAuthError('Login link was invalid. Please start signing in again.');
        return;
      }

      pendingAuthHandoff = null;
      if (!pendingHandoff || pendingHandoff.expiresAt < Date.now()) {
        console.error('[main] Deep link auth payload has no active PKCE verifier.');
        sendAuthError('Login link expired. Please start signing in again.');
        return;
      }

      void completeSupabaseSessionExchange(code, pendingHandoff.verifier);
    }
  } catch {
    console.error('[main] Failed to parse deep link URL.');
    sendAuthError('Could not process the login link.');
  }
}

function getAuthBaseUrl(): URL | null {
  try {
    const url = new URL(AUTH_BASE_URL);
    const isLocalDevelopment =
      IS_DEV && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !isLocalDevelopment) {
      return null;
    }
    return new URL(url.origin);
  } catch {
    return null;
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
  code: string,
  verifier: string
): Promise<void> {
  try {
    const authBaseUrl = getAuthBaseUrl();
    if (!authBaseUrl || !isValidAuthCodeVerifier(verifier)) {
      sendAuthError('Secure sign-in is not configured correctly. Please try again.');
      return;
    }

    const redemptionResponse = await fetch(
      new URL('/api/auth/desktop-handoff/redeem', authBaseUrl),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, verifier }),
      }
    );
    if (!redemptionResponse.ok) {
      console.error(
        '[main] Desktop handoff redemption failed with status:',
        redemptionResponse.status
      );
      sendAuthError('Secure sign-in could not be completed. Please start signing in again.');
      return;
    }

    const handoff = (await redemptionResponse.json()) as {
      accessToken?: unknown;
      refreshToken?: unknown;
    };
    if (typeof handoff.accessToken !== 'string' || typeof handoff.refreshToken !== 'string') {
      console.error('[main] Desktop handoff response did not contain session tokens.');
      sendAuthError('Secure sign-in returned an invalid response. Please try again.');
      return;
    }

    const client = getSupabaseClient();

    const { data: sessionData, error: sessionError } = await client.auth.setSession({
      access_token: handoff.accessToken,
      refresh_token: handoff.refreshToken,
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
    setUserContext(userId, profileRow.tier, sessionData.session.refresh_token);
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

    setUserContext(cachedPayload.userId, profileRow.tier, sessionData.session.refresh_token);
    void syncFromSupabase(sessionData.session.access_token, mainWindow);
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

function buildDeepgramProxyUrl(tier: UserTier): string {
  if (!DEEPGRAM_PROXY_URL) {
    throw new Error('Deepgram proxy is not configured for this build.');
  }
  const url = new URL('/v1/listen', DEEPGRAM_PROXY_URL);
  if (url.protocol === 'https:') {
    url.protocol = 'wss:';
  } else if (url.protocol === 'http:') {
    url.protocol = 'ws:';
  } else if (url.protocol !== 'wss:' && url.protocol !== 'ws:') {
    throw new Error('Deepgram proxy URL must use HTTPS or WSS.');
  }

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

  url.search = params.toString();
  return url.toString();
}

async function openDeepgramSocket(tier: UserTier, accessToken: string | null): Promise<IpcResult<null>> {
  if (deepgramSocket?.readyState === WebSocket.OPEN) {
    return { success: true, data: null, errorMessage: null };
  }
  if (!accessToken) {
    return { success: false, data: null, errorMessage: 'Sign in is required for transcription.' };
  }

  let socket: WebSocket | null = null;
  try {
    const connection = new WebSocket(buildDeepgramProxyUrl(tier), {
      headers: { Authorization: `Bearer ${accessToken}` },
      handshakeTimeout: 15_000,
    });
    socket = connection;
    deepgramSocket = connection;

    connection.on('open', () => {
      console.log('[main] Metered Deepgram proxy connection established.');
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.CAPTURE_STATE_CHANGED, {
          isCapturing: true,
          hasSystemAudio: true,
          hasMicAudio: true,
          startedAtMs: Date.now(),
        });
      }
    });

    connection.on('message', (rawMessage: WebSocket.RawData) => {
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

    connection.on('error', (socketError: Error) => {
      console.error('[main] Metered transcription WebSocket error:', socketError.message);
    });

    connection.on('close', (code: number, reason: Buffer) => {
      console.log('[main] Metered transcription WebSocket closed:', code, reason.toString());
      if (deepgramSocket !== connection) return;
      deepgramSocket = null;
      closeAudioHarvestWindow();
      if (code === 4001) {
        markFreeLimitReached(mainWindow);
      } else {
        stopTimer(mainWindow);
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.CAPTURE_STATE_CHANGED, {
          isCapturing: false,
          hasSystemAudio: false,
          hasMicAudio: false,
          startedAtMs: null,
        });
      }
    });

    await new Promise<void>((resolve, reject) => {
      const cleanup = (): void => {
        connection.off('open', onOpen);
        connection.off('error', onError);
        connection.off('close', onClose);
        connection.off('unexpected-response', onUnexpectedResponse);
      };
      const onOpen = (): void => {
        cleanup();
        resolve();
      };
      const onError = (error: Error): void => {
        cleanup();
        reject(error);
      };
      const onClose = (code: number, reason: Buffer): void => {
        cleanup();
        reject(new Error(`Transcription proxy closed the connection (${code}): ${reason.toString()}`));
      };
      const onUnexpectedResponse = (
        _request: import('http').ClientRequest,
        response: import('http').IncomingMessage
      ): void => {
        const status = response.statusCode ?? 0;
        const message = status === 429
          ? 'The free transcription limit has been reached.'
          : status === 409
            ? 'Another transcription session is active for this account.'
            : `Transcription proxy rejected the connection (${status}).`;
        response.resume();
        cleanup();
        reject(new Error(message));
      };

      connection.once('open', onOpen);
      connection.once('error', onError);
      connection.once('close', onClose);
      connection.once('unexpected-response', onUnexpectedResponse);
    });

    return { success: true, data: null, errorMessage: null };
  } catch (error) {
    if (socket && deepgramSocket === socket) {
      socket.terminate();
      deepgramSocket = null;
    }
    return {
      success: false,
      data: null,
      errorMessage: error instanceof Error ? error.message : 'Failed to open metered transcription socket.',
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

async function closeDeepgramSocket(): Promise<void> {
  const socket = deepgramSocket;
  if (!socket) return;

  deepgramSocket = null;
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'CloseStream' }));
  }
  if (socket.readyState === WebSocket.CLOSED) return;

  await new Promise<void>((resolve) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout>;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve();
    };

    timeout = setTimeout(() => {
      socket.terminate();
      finish();
    }, 5_000);
    timeout.unref();
    socket.once('close', finish);

    try {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'CloseStream' }), (error) => {
          if (error) {
            console.error('[main] Failed to send Deepgram CloseStream message:', error.message);
            socket.terminate();
            finish();
          }
        });
      }
      socket.close();
    } catch (error) {
      console.error('[main] Failed to close metered transcription socket:', error);
      socket.terminate();
      finish();
    }
  });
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
    } else {
      closeAudioHarvestWindow();
    }

    return openResult;
  }
);

ipcMain.handle(IPC_CHANNELS.STOP_CAPTURE, async (_event, accessToken?: string) => {
  await closeDeepgramSocket();
  closeAudioHarvestWindow();

  // ── Task 3: Stop timer and refresh server-metered usage ────────────────
  stopTimer(mainWindow);
  if (accessToken) {
    await syncToSupabase(accessToken);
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
  const authBaseUrl = getAuthBaseUrl();
  if (!authBaseUrl) {
    return {
      success: false,
      data: null,
      errorMessage: 'Secure sign-in requires a configured HTTPS web app URL.',
    };
  }

  const verifier = createAuthCodeVerifier();
  const codeChallenge = createAuthCodeChallenge(verifier);
  const redirectUrl = new URL('/auth', authBaseUrl);
  redirectUrl.searchParams.set('code_challenge', codeChallenge);
  const loginUrl = new URL('/auth/v1/authorize', `${SUPABASE_URL.replace(/\/+$/, '')}/`);
  loginUrl.searchParams.set('provider', 'google');
  loginUrl.searchParams.set('redirect_to', redirectUrl.toString());
  pendingAuthHandoff = {
    verifier,
    expiresAt: Date.now() + AUTH_HANDOFF_TTL_MS,
  };

  try {
    await shell.openExternal(loginUrl.toString());
    return { success: true, data: null, errorMessage: null };
  } catch (error) {
    if (pendingAuthHandoff?.verifier === verifier) {
      pendingAuthHandoff = null;
    }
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
  await closeDeepgramSocket();
  closeAudioHarvestWindow();
  stopTimer(mainWindow);
  setUserContext(null, 'FREE');
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(IPC_CHANNELS.CAPTURE_STATE_CHANGED, {
      isCapturing: false,
      hasSystemAudio: false,
      hasMicAudio: false,
      startedAtMs: null,
    });
  }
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
