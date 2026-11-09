/**
 * PulseScribe — Shared Type Definitions
 * These types are imported by main, preload, and renderer processes.
 * Keeping them in one file guarantees the IPC contract never drifts
 * between the three isolated worlds.
 */

export type UserTier = 'FREE' | 'PLUS' | 'PRO';

export type AIProvider = 'GEMINI' | 'NVIDIA_NIM';

export interface LocalApiKeyConfig {
  provider: AIProvider;
  apiKey: string;
}

export interface SupabaseProfileRow {
  id: string;
  tier: UserTier;
  email: string;
  slack_webhook_url: string | null;
  created_at: string;
}

export interface AuthSessionPayload {
  accessToken: string;
  refreshToken: string;
  userId: string;
  email: string;
  tier: UserTier;
  slackWebhookUrl: string | null;
}

export type SpeakerLabel = 'Me' | 'Meeting' | string;

export interface TranscriptSegment {
  id: string;
  speaker: SpeakerLabel;
  speakerIndex: number | null;
  text: string;
  isFinal: boolean;
  timestampMs: number;
  confidence: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  imageDataUrl?: string;
  createdAtMs: number;
  isStreaming?: boolean;
}

export interface DeepgramWordAlternative {
  transcript: string;
  confidence: number;
  words: Array<{
    word: string;
    start: number;
    end: number;
    confidence: number;
    speaker?: number;
  }>;
}

export interface DeepgramResponse {
  type: string;
  channel_index: [number, number];
  duration: number;
  start: number;
  is_final: boolean;
  speech_final: boolean;
  channel: {
    alternatives: DeepgramWordAlternative[];
  };
}

export interface CaptureState {
  isCapturing: boolean;
  hasSystemAudio: boolean;
  hasMicAudio: boolean;
  startedAtMs: number | null;
}

export interface SnapshotResult {
  success: boolean;
  dataUrl: string | null;
  errorMessage: string | null;
}

export interface IpcResult<T> {
  success: boolean;
  data: T | null;
  errorMessage: string | null;
}

/**
 * Channel name constants — using a const object instead of magic strings
 * everywhere prevents typos from silently breaking IPC routing.
 */
export const IPC_CHANNELS = {
  START_CAPTURE: 'capture:start',
  STOP_CAPTURE: 'capture:stop',
  CAPTURE_STATE_CHANGED: 'capture:state-changed',
  TRANSCRIPT_CHUNK: 'capture:transcript-chunk',
  SAVE_LOCAL_API_KEY: 'config:save-local-api-key',
  GET_LOCAL_API_KEY: 'config:get-local-api-key',
  TRIGGER_LOGIN_STREAM: 'auth:trigger-login',
  AUTH_STATE_CHANGED: 'auth:state-changed',
  VALIDATE_TOKEN: 'auth:validate-token',
  LOGOUT: 'auth:logout',
  CAPTURE_DESKTOP_SNAPSHOT: 'desktop:capture-snapshot',
  EXPORT_MARKDOWN: 'export:markdown',
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_CLOSE: 'window:close',
  OPEN_RAZORPAY_CHECKOUT: 'billing:open-razorpay-checkout',
  // ── Usage / billing timer (Task 3) ──────────────────────────────────
  GET_MINUTES_USED: 'usage:get-minutes-used',
  MEETING_START_TIMER: 'usage:meeting-start',
  MEETING_STOP_TIMER: 'usage:meeting-stop',
  MINUTES_TICK: 'usage:minutes-tick',
  LIMIT_REACHED: 'usage:limit-reached',
} as const;

// ── Usage timer state broadcast to renderer ────────────────────────────────
export interface UsageState {
  minutesUsed: number;
  limitMinutes: number;
  isLimitReached: boolean;
  isTimerRunning: boolean;
}

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
