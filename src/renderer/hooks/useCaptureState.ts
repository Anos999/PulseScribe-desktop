import { useState, useEffect, useCallback } from 'react';
import type { CaptureState, IpcResult, UserTier, UsageState } from '@shared/types';

export interface UseCaptureStateReturn {
  captureState: CaptureState;
  startCapture: () => Promise<{ success: boolean; errorMessage: string | null }>;
  stopCapture: () => Promise<void>;
  elapsedSeconds: number;
}

const INITIAL_CAPTURE_STATE: CaptureState = {
  isCapturing: false,
  hasSystemAudio: false,
  hasMicAudio: false,
  startedAtMs: null,
};

export function useCaptureState(
  tier: UserTier,
  accessToken: string | null = null
): UseCaptureStateReturn {
  const [captureState, setCaptureState] = useState<CaptureState>(INITIAL_CAPTURE_STATE);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Subscribe to capture state broadcasts from main process.
  useEffect(() => {
    const removeListener = window.pulseAPI.onCaptureStateChanged((state: CaptureState) => {
      setCaptureState(state);
      if (!state.isCapturing) {
        setElapsedSeconds(0);
      }
    });
    return () => removeListener();
  }, []);

  // ── Task 4: Gracefully terminate mic loopback when FREE limit fires ────────
  // The main process broadcasts LIMIT_REACHED via onLimitReached. When that
  // fires while a session is active, we force-stop capture immediately so
  // audio is not silently discarded past the billing boundary.
  useEffect(() => {
    if (tier !== 'FREE') return;

    const removeLimitListener = window.pulseAPI.onLimitReached(
      async (_state: UsageState) => {
        if (captureState.isCapturing) {
          console.log('[useCaptureState] FREE tier limit reached — terminating capture.');
          await window.pulseAPI.stopCapture(accessToken ?? undefined);
          setCaptureState(INITIAL_CAPTURE_STATE);
          setElapsedSeconds(0);
        }
      }
    );

    return () => removeLimitListener();
  }, [tier, accessToken, captureState.isCapturing]);

  // Elapsed wall-clock timer
  useEffect(() => {
    if (!captureState.isCapturing || captureState.startedAtMs === null) {
      setElapsedSeconds(0);
      return;
    }
    const intervalId = window.setInterval(() => {
      const elapsed = Math.floor(
        (Date.now() - (captureState.startedAtMs ?? Date.now())) / 1000
      );
      setElapsedSeconds(elapsed);
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [captureState.isCapturing, captureState.startedAtMs]);

  const startCapture = useCallback(async () => {
    const result: IpcResult<null> = await window.pulseAPI.startCapture(tier, accessToken);
    return { success: result.success, errorMessage: result.errorMessage };
  }, [tier, accessToken]);

  const stopCapture = useCallback(async () => {
    await window.pulseAPI.stopCapture(accessToken ?? undefined);
    setCaptureState(INITIAL_CAPTURE_STATE);
    setElapsedSeconds(0);
  }, [accessToken]);

  return { captureState, startCapture, stopCapture, elapsedSeconds };
}
