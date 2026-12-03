/**
 * PulseScribe — Free Tier Paywall Overlay  (Task 4)
 *
 * Rendered as an absolutely positioned overlay on top of the main app
 * when a FREE tier user has consumed all 120 minutes. It blocks all
 * interaction with the recording/copilot UI and provides a clear upgrade CTA.
 *
 * Design decisions:
 *  - Full-panel overlay (not a modal) so there is no way to dismiss it
 *    without upgrading — the Free Tier limit is a hard gate.
 *  - Shows exact minutes consumed so the user understands what triggered it.
 *  - Two actions: Upgrade (Razorpay subscription flow) and Sign In (for users who
 *    may have already upgraded on another device).
 */

import React, { useState } from 'react';
import type { UserTier } from '@shared/types';

interface FreeTierPaywallProps {
  minutesUsed: number;
  limitMinutes: number;
  accessToken: string | null;
  onSignIn: () => void;
}

export function FreeTierPaywall({
  minutesUsed,
  limitMinutes,
  accessToken,
  onSignIn,
}: FreeTierPaywallProps): React.ReactElement {
  const [loadingTier, setLoadingTier] = useState<UserTier | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const startCheckout = async (tier: 'PLUS' | 'PRO'): Promise<void> => {
    if (!accessToken) {
      setCheckoutError('Sign in before starting a subscription.');
      return;
    }

    setLoadingTier(tier);
    setCheckoutError(null);
    try {
      const apiBase = import.meta.env.VITE_PULSESCRIBE_API_URL || 'https://pulsescribe.app';
      const response = await fetch(new URL('/api/razorpay/subscriptions', apiBase), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ tier }),
      });
      const result = (await response.json()) as {
        checkoutUrl?: string;
        error?: string;
      };

      if (!response.ok || !result.checkoutUrl) {
        throw new Error(result.error ?? 'Could not start checkout.');
      }

      const checkoutUrl = new URL(result.checkoutUrl);
      if (checkoutUrl.protocol !== 'https:' || checkoutUrl.hostname !== 'rzp.io') {
        throw new Error('Razorpay returned an untrusted checkout URL.');
      }

      const openResult = await window.pulseAPI.openRazorpayCheckout(checkoutUrl.toString());
      if (!openResult.success) {
        throw new Error(openResult.errorMessage ?? 'Could not open Razorpay checkout.');
      }
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : 'Could not start checkout.');
    } finally {
      setLoadingTier(null);
    }
  };

  return (
    <div
      className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-surface px-5 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="paywall-title"
    >
      {/* Glow orb */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/4 h-56 w-56 -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-500/20 blur-[80px]"
      />

      <div className="relative z-10 flex w-full max-w-sm flex-col items-center gap-5 text-center">
        {/* Icon */}
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/20 to-violet-500/20 ring-1 ring-indigo-400/30">
          <svg
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="url(#paywallGrad)"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <defs>
              <linearGradient id="paywallGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#818cf8" />
                <stop offset="100%" stopColor="#a78bfa" />
              </linearGradient>
            </defs>
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </div>

        {/* Headline */}
        <div>
          <h2
            id="paywall-title"
            className="mb-1.5 text-[18px] font-black tracking-tight text-white/95"
          >
            Free Tier Limit Reached
          </h2>
          <p className="text-[13px] leading-relaxed text-white/50">
            You&apos;ve used{' '}
            <span className="font-semibold text-white/80">
              {minutesUsed} of {limitMinutes} minutes
            </span>{' '}
            included in the Free Tier. Upgrade to continue transcribing unlimited meetings.
          </p>
        </div>

        {/* Usage bar */}
        <div className="w-full">
          <div className="mb-1.5 flex items-center justify-between text-[10px] text-white/30">
            <span>Free Tier usage</span>
            <span className="text-red-400 font-medium">{minutesUsed} / {limitMinutes} min</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-red-500 to-red-400"
              style={{ width: '100%' }}
            />
          </div>
        </div>

        {/* What you get */}
        <div className="w-full rounded-xl border border-indigo-400/15 bg-indigo-500/[0.07] p-4 text-left">
          <p className="mb-2.5 text-[10px] font-semibold uppercase tracking-widest text-indigo-300/70">
            Unlock with Plus or Pro
          </p>
          <ul className="space-y-2">
            {[
              { icon: '⏱️', text: 'Unlimited meeting minutes' },
              { icon: '🤖', text: 'Hosted AI Copilot — no API key needed' },
              { icon: '📋', text: 'Executive Summary exports' },
              { icon: '🗣️', text: 'Advanced speaker diarization (Pro)' },
              { icon: '📡', text: 'Slack & Notion sync (Pro)' },
            ].map(({ icon, text }) => (
              <li key={text} className="flex items-center gap-2.5 text-[12px] text-white/60">
                <span className="text-base">{icon}</span>
                {text}
              </li>
            ))}
          </ul>
        </div>

        {checkoutError && (
          <p role="alert" className="text-[12px] text-red-700">
            {checkoutError}
          </p>
        )}

        <button
          type="button"
          onClick={() => void startCheckout('PRO')}
          disabled={loadingTier !== null}
          className="block w-full rounded-xl bg-gradient-to-r from-indigo-500 to-violet-500 py-3.5 text-center text-[14px] font-bold text-white shadow-glow-indigo transition hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
        >
          {loadingTier === 'PRO' ? 'Preparing checkout…' : 'Upgrade to Pro — ₹1,999/mo →'}
        </button>

        <button
          type="button"
          onClick={() => void startCheckout('PLUS')}
          disabled={loadingTier !== null}
          className="block w-full rounded-xl border border-white/[0.08] bg-white/[0.04] py-2.5 text-center text-[13px] font-medium text-white/60 transition hover:bg-white/[0.07] hover:text-white/85 disabled:cursor-wait disabled:opacity-60"
        >
          {loadingTier === 'PLUS' ? 'Preparing checkout…' : 'Start with Plus — ₹799/mo'}
        </button>

        {/* Already upgraded? */}
        <button
          type="button"
          onClick={onSignIn}
          className="text-[11px] text-white/30 transition hover:text-white/60"
        >
          Already upgraded? Sign in to refresh your plan →
        </button>
      </div>
    </div>
  );
}

/**
 * Inline usage badge shown in the Live Scribe tab toolbar when the user
 * is approaching (>= 90 min) or has hit the Free Tier limit.
 */
export function UsageBadge({
  minutesUsed,
  limitMinutes,
  isLimitReached,
  tier,
}: {
  minutesUsed: number;
  limitMinutes: number;
  isLimitReached: boolean;
  tier: string;
}): React.ReactElement | null {
  // Don't show for paid tiers
  if (tier !== 'FREE') return null;

  const isWarning = minutesUsed >= 90 && !isLimitReached;

  if (!isWarning && !isLimitReached) return null;

  return (
    <div
      className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] font-medium ${
        isLimitReached
          ? 'bg-red-500/15 text-red-400 ring-1 ring-red-500/25'
          : 'bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25'
      }`}
    >
      {isLimitReached ? '🔒' : '⚠️'}
      {isLimitReached
        ? `${limitMinutes}m limit reached`
        : `${limitMinutes - minutesUsed}m remaining`}
    </div>
  );
}
