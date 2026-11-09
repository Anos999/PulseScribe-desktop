/**
 * PulseScribe — Preload Script (Main Window)
 *
 * Runs in an isolated context with access to a limited slice of Node APIs
 * via contextBridge. Nothing here is reachable from the renderer's global
 * scope except the explicitly exposed `window.pulseAPI` object, and the
 * renderer can never reach `require`, `process`, or raw `ipcRenderer`.
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC_CHANNELS,
  type AuthSessionPayload,
  type LocalApiKeyConfig,
  type TranscriptSegment,
  type CaptureState,
  type SnapshotResult,
  type IpcResult,
  type UserTier,
  type UsageState,
} from '../shared/types';

const pulseAPI = {
  // ---- Capture lifecycle -------------------------------------------------
  startCapture: (tier: UserTier, accessToken: string | null = null): Promise<IpcResult<null>> =>
    ipcRenderer.invoke(IPC_CHANNELS.START_CAPTURE, tier, accessToken),

  stopCapture: (accessToken?: string): Promise<IpcResult<null>> =>
    ipcRenderer.invoke(IPC_CHANNELS.STOP_CAPTURE, accessToken),

  sendAudioChunk: (chunk: ArrayBuffer): void => {
    ipcRenderer.send('capture:audio-chunk', chunk);
  },

  onTranscriptChunk: (callback: (segment: TranscriptSegment) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, segment: TranscriptSegment): void => {
      callback(segment);
    };
    ipcRenderer.on(IPC_CHANNELS.TRANSCRIPT_CHUNK, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.TRANSCRIPT_CHUNK, listener);
  },

  onCaptureStateChanged: (callback: (state: CaptureState) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: CaptureState): void => {
      callback(state);
    };
    ipcRenderer.on(IPC_CHANNELS.CAPTURE_STATE_CHANGED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.CAPTURE_STATE_CHANGED, listener);
  },

  // ---- BYOK local API key (Free tier) ------------------------------------
  saveLocalApiKey: (config: LocalApiKeyConfig): Promise<IpcResult<null>> =>
    ipcRenderer.invoke(IPC_CHANNELS.SAVE_LOCAL_API_KEY, config),

  getLocalApiKey: (): Promise<IpcResult<LocalApiKeyConfig>> =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_LOCAL_API_KEY),

  // ---- Auth ---------------------------------------------------------------
  triggerLoginStream: (): Promise<IpcResult<null>> =>
    ipcRenderer.invoke(IPC_CHANNELS.TRIGGER_LOGIN_STREAM),

  logout: (): Promise<IpcResult<null>> => ipcRenderer.invoke(IPC_CHANNELS.LOGOUT),

  validateToken: (): Promise<IpcResult<boolean>> =>
    ipcRenderer.invoke(IPC_CHANNELS.VALIDATE_TOKEN),

  onAuthStateChanged: (
    callback: (result: IpcResult<AuthSessionPayload>) => void
  ): (() => void) => {
    const listener = (_event: IpcRendererEvent, result: IpcResult<AuthSessionPayload>): void => {
      callback(result);
    };
    ipcRenderer.on(IPC_CHANNELS.AUTH_STATE_CHANGED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AUTH_STATE_CHANGED, listener);
  },

  // ---- Multimodal snapshot (Pro tier) -------------------------------------
  captureDesktopSnapshot: (): Promise<SnapshotResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_DESKTOP_SNAPSHOT),

  // ---- Export ---------------------------------------------------------------
  exportMarkdown: (fileName: string, markdownContent: string): Promise<IpcResult<string>> =>
    ipcRenderer.invoke(IPC_CHANNELS.EXPORT_MARKDOWN, fileName, markdownContent),

  // ---- Window chrome --------------------------------------------------------
  minimizeWindow: (): void => ipcRenderer.send(IPC_CHANNELS.WINDOW_MINIMIZE),
  closeWindow: (): void => ipcRenderer.send(IPC_CHANNELS.WINDOW_CLOSE),
  openRazorpayCheckout: (url: string): Promise<IpcResult<null>> =>
    ipcRenderer.invoke(IPC_CHANNELS.OPEN_RAZORPAY_CHECKOUT, url),

  // ---- Usage timer (Task 3) -------------------------------------------------
  getMinutesUsed: (): Promise<UsageState> =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_MINUTES_USED),

  startMeetingTimer: (tier: UserTier): Promise<UsageState> =>
    ipcRenderer.invoke(IPC_CHANNELS.MEETING_START_TIMER, tier),

  stopMeetingTimer: (accessToken?: string): Promise<UsageState> =>
    ipcRenderer.invoke(IPC_CHANNELS.MEETING_STOP_TIMER, accessToken),

  onMinutesTick: (callback: (state: UsageState) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: UsageState): void => {
      callback(state);
    };
    ipcRenderer.on(IPC_CHANNELS.MINUTES_TICK, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.MINUTES_TICK, listener);
  },

  onLimitReached: (callback: (state: UsageState) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: UsageState): void => {
      callback(state);
    };
    ipcRenderer.on(IPC_CHANNELS.LIMIT_REACHED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.LIMIT_REACHED, listener);
  },
};

export type PulseAPI = typeof pulseAPI;

contextBridge.exposeInMainWorld('pulseAPI', pulseAPI);
