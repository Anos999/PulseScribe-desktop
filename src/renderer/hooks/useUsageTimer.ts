/**
 * PulseScribe — useUsageTimer Hook  (Task 4)
 *
 * Bridges the main-process usage timer (IPC) into React state.
 * Provides the current minutesUsed, limit, and isLimitReached flag
 * to any component that needs to enforce the 120-minute Free Tier gate.
 */

import { useState, useEffect } from 'react';
import type { UsageState, UserTier } from '@shared/types';

const STRIPE_PRO_LINK =
  typeof process !== 'undefined'
    ? (import.meta.env?.VITE_STRIPE_PRO_LINK as string | undefined) ?? 'https://pulsescribe.app/#pricing'
    : 'https://pulsescribe.app/#pricing';
const STRIPE_PLUS_LINK =
  typeof process !== 'undefined'
    ? (import.meta.env?.VITE_STRIPE_PLUS_LINK as string | undefined) ?? 'https://pulsescribe.app/#pricing'
    : 'https://pulsescribe.app/#pricing';

export interface UseUsageTimerReturn {
  minutesUsed: number;
  limitMinutes: number;
  minutesRemaining: number;
  isLimitReached: boolean;
  isTimerRunning: boolean;
  percentageUsed: number;
  stripeProLink: string;
  stripePlusLink: string;
}

export function useUsageTimer(tier: UserTier): UseUsageTimerReturn {
  const [usageState, setUsageState] = useState<UsageState>({
    minutesUsed: 0,
    limitMinutes: 120,
    isLimitReached: false,
    isTimerRunning: false,
  });

  // Load initial state from main process on mount
  useEffect(() => {
    void window.pulseAPI.getMinutesUsed().then((state) => {
      setUsageState(state);
    });
  }, []);

  // Subscribe to per-minute tick broadcasts
  useEffect(() => {
    const removeTickListener = window.pulseAPI.onMinutesTick((state: UsageState) => {
      setUsageState(state);
    });

    const removeLimitListener = window.pulseAPI.onLimitReached((state: UsageState) => {
      setUsageState(state);
    });

    return () => {
      removeTickListener();
      removeLimitListener();
    };
  }, []);

  const minutesRemaining = Math.max(
    0,
    usageState.limitMinutes - usageState.minutesUsed
  );

  const percentageUsed =
    usageState.limitMinutes > 0
      ? Math.min(100, Math.round((usageState.minutesUsed / usageState.limitMinutes) * 100))
      : 0;

  // Only enforce the limit for FREE tier — PLUS/PRO see the timer but no gate
  const isLimitReached = tier === 'FREE' && usageState.isLimitReached;

  return {
    minutesUsed: usageState.minutesUsed,
    limitMinutes: usageState.limitMinutes,
    minutesRemaining,
    isLimitReached,
    isTimerRunning: usageState.isTimerRunning,
    percentageUsed,
    stripeProLink: STRIPE_PRO_LINK,
    stripePlusLink: STRIPE_PLUS_LINK,
  };
}
