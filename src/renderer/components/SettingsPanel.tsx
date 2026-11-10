import React, { useState, useCallback } from 'react';
import type { AIProvider, LocalApiKeyConfig, UserTier } from '@shared/types';

interface SettingsPanelProps {
  tier: UserTier;
  email: string | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  localApiKeyConfig: LocalApiKeyConfig | null;
  onLogin: () => Promise<void>;
  onLogout: () => Promise<void>;
  onSaveLocalApiKey: (config: LocalApiKeyConfig) => Promise<{ success: boolean; errorMessage: string | null }>;
  onClose: () => void;
}

const TIER_LABELS: Record<UserTier, string> = {
  FREE: 'Free',
  PLUS: 'Plus',
  PRO: 'Pro',
};

const TIER_COLORS: Record<UserTier, string> = {
  FREE: 'bg-white/10 text-white/50',
  PLUS: 'bg-blue-500/20 text-blue-300 ring-1 ring-blue-500/30',
  PRO: 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/30',
};

export function SettingsPanel({
  tier,
  email,
  accessToken,
  isAuthenticated,
  localApiKeyConfig,
  onLogin,
  onLogout,
  onSaveLocalApiKey,
  onClose,
}: SettingsPanelProps): React.ReactElement {
  const [selectedProvider, setSelectedProvider] = useState<AIProvider>(
    localApiKeyConfig?.provider ?? 'GEMINI'
  );
  const [apiKeyInput, setApiKeyInput] = useState(localApiKeyConfig?.apiKey ?? '');
  const [isSavingKey, setIsSavingKey] = useState(false);
  const [keyFeedback, setKeyFeedback] = useState<{ text: string; isError: boolean } | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isLoadingCancellation, setIsLoadingCancellation] = useState(false);
  const [isCancellingSubscription, setIsCancellingSubscription] = useState(false);
  const [cancelAtPeriodEnd, setCancelAtPeriodEnd] = useState<boolean | null>(null);
  const [cancellationMessage, setCancellationMessage] = useState<string | null>(null);
  const [showKeyValue, setShowKeyValue] = useState(false);

  React.useEffect(() => {
    if (!isAuthenticated || tier === 'FREE' || !accessToken) {
      setCancelAtPeriodEnd(null);
      return;
    }

    const controller = new AbortController();
    const loadCancellationState = async (): Promise<void> => {
      setIsLoadingCancellation(true);
      setCancellationMessage(null);
      try {
        const apiBase = import.meta.env.VITE_PULSESCRIBE_API_URL || 'https://pulsescribe.app';
        const response = await fetch(new URL('/api/razorpay/subscriptions/manage', apiBase), {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: controller.signal,
        });
        const result = (await response.json()) as {
          cancelAtPeriodEnd?: boolean;
          error?: string;
        };
        if (!response.ok) {
          throw new Error(result.error ?? 'Could not load subscription details.');
        }
        setCancelAtPeriodEnd(result.cancelAtPeriodEnd ?? false);
      } catch (error) {
        if (controller.signal.aborted) return;
        setCancellationMessage(
          error instanceof Error ? error.message : 'Could not load subscription details.'
        );
      } finally {
        if (!controller.signal.aborted) setIsLoadingCancellation(false);
      }
    };

    void loadCancellationState();
    return () => controller.abort();
  }, [accessToken, isAuthenticated, tier]);

  const handleSaveKey = useCallback(async () => {
    if (!apiKeyInput.trim()) {
      setKeyFeedback({ text: 'API key cannot be empty.', isError: true });
      return;
    }

    setIsSavingKey(true);
    setKeyFeedback(null);

    const result = await onSaveLocalApiKey({
      provider: selectedProvider,
      apiKey: apiKeyInput.trim(),
    });

    setIsSavingKey(false);

    if (result.success) {
      setKeyFeedback({ text: '✓ Key saved securely to OS keychain.', isError: false });
      setShowKeyValue(false);
      window.setTimeout(() => setKeyFeedback(null), 4000);
    } else {
      setKeyFeedback({ text: result.errorMessage ?? 'Failed to save key.', isError: true });
    }
  }, [apiKeyInput, selectedProvider, onSaveLocalApiKey]);

  const handleLogin = useCallback(async () => {
    setIsLoggingIn(true);
    await onLogin();
    setIsLoggingIn(false);
  }, [onLogin]);

  const handleLogout = useCallback(async () => {
    setIsLoggingOut(true);
    await onLogout();
    setIsLoggingOut(false);
  }, [onLogout]);

  const handleCancelSubscription = useCallback(async () => {
    if (!accessToken) {
      setCancellationMessage('Sign in before managing your subscription.');
      return;
    }
    if (
      !window.confirm(
        'Stop your subscription from renewing? Your paid features will remain available until the end of the current billing period.'
      )
    ) {
      return;
    }

    setIsCancellingSubscription(true);
    setCancellationMessage(null);
    try {
      const apiBase = import.meta.env.VITE_PULSESCRIBE_API_URL || 'https://pulsescribe.app';
      const response = await fetch(new URL('/api/razorpay/subscriptions/manage', apiBase), {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const result = (await response.json()) as {
        cancelAtPeriodEnd?: boolean;
        error?: string;
      };
      if (!response.ok || result.cancelAtPeriodEnd !== true) {
        throw new Error(result.error ?? 'Could not schedule subscription cancellation.');
      }
      setCancelAtPeriodEnd(true);
      setCancellationMessage(
        'Renewal is stopped. Your paid features remain active until the end of this billing period.'
      );
    } catch (error) {
      setCancellationMessage(
        error instanceof Error ? error.message : 'Could not schedule subscription cancellation.'
      );
    } finally {
      setIsCancellingSubscription(false);
    }
  }, [accessToken]);

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-surface animate-slide-up">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] px-4 py-3">
        <h2 className="text-[13px] font-semibold text-white/90">Settings</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-white/40 transition hover:bg-white/08 hover:text-white/80"
        >
          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <line x1="1" y1="1" x2="11" y2="11" />
            <line x1="11" y1="1" x2="1" y2="11" />
          </svg>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* Account section */}
        <section className="border-b border-white/[0.06] px-4 py-4">
          <p className="mb-3 text-[10px] font-semibold uppercase tracking-widest text-white/30">
            Account
          </p>

          {isAuthenticated ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[12px] text-white/80">{email}</span>
                  <span className="text-[10px] text-white/35">Signed in</span>
                </div>
                <span className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${TIER_COLORS[tier]}`}>
                  {TIER_LABELS[tier]}
                </span>
              </div>

              {tier !== 'PRO' && (
                <a
                  href="https://pulsescribe.app/pricing"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-center text-[12px] font-medium text-amber-300 transition hover:bg-amber-500/15"
                >
                  {tier === 'FREE' ? 'Upgrade to Plus or Pro →' : 'Upgrade to Pro →'}
                </a>
              )}

              {tier !== 'FREE' && (
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                  <p className="mb-2 text-[11px] font-medium text-white/65">
                    Subscription renewal
                  </p>
                  {isLoadingCancellation ? (
                    <p className="text-[11px] text-white/35">Checking subscription…</p>
                  ) : cancelAtPeriodEnd ? (
                    <p className="text-[11px] leading-relaxed text-emerald-300/80">
                      Renewal is stopped. Your paid features remain active until the end of this
                      billing period.
                    </p>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleCancelSubscription()}
                      disabled={isCancellingSubscription || cancelAtPeriodEnd === null}
                      className="w-full rounded-lg border border-white/10 px-3 py-2 text-[11px] text-white/55 transition hover:border-red-400/30 hover:bg-red-400/5 hover:text-red-200 disabled:opacity-40"
                    >
                      {isCancellingSubscription ? 'Scheduling cancellation…' : 'Stop subscription renewal'}
                    </button>
                  )}
                  {cancellationMessage && (
                    <p role="status" className="mt-2 text-[10px] leading-relaxed text-white/45">
                      {cancellationMessage}
                    </p>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleLogout()}
                disabled={isLoggingOut}
                className="w-full rounded-xl border border-white/08 px-3 py-2 text-[12px] text-white/50 transition hover:bg-white/05 hover:text-white/70 disabled:opacity-40"
              >
                {isLoggingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-[12px] leading-relaxed text-white/45">
                Sign in to unlock Plus and Pro features: hosted AI, executive summaries, advanced
                diarization, and Slack sync.
              </p>
              <button
                type="button"
                onClick={() => void handleLogin()}
                disabled={isLoggingIn}
                className="w-full rounded-xl bg-accent py-2.5 text-[13px] font-semibold text-white shadow-glow transition hover:bg-accent-hover disabled:opacity-50"
              >
                {isLoggingIn ? 'Opening browser…' : 'Sign in with Google'}
              </button>
            </div>
          )}
        </section>

        {/* Free tier BYOK section — only relevant when FREE */}
        {tier === 'FREE' && (
          <section className="border-b border-white/[0.06] px-4 py-4">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-white/30">
              Your AI Key (Free Tier)
            </p>
            <p className="mb-3 text-[11px] leading-relaxed text-white/35">
              Add your own free Gemini or NIM key to enable the Meeting Copilot. Your key is
              encrypted and stored locally — it never leaves your machine.
            </p>

            {/* Provider picker */}
            <div className="mb-3 flex rounded-lg bg-white/[0.04] p-0.5">
              {(['GEMINI', 'NVIDIA_NIM'] as AIProvider[]).map((provider) => (
                <button
                  key={provider}
                  type="button"
                  onClick={() => setSelectedProvider(provider)}
                  className={`flex-1 rounded-md py-1.5 text-[11px] font-medium transition ${
                    selectedProvider === provider
                      ? 'bg-white/10 text-white/90'
                      : 'text-white/35 hover:text-white/60'
                  }`}
                >
                  {provider === 'GEMINI' ? 'Gemini Flash' : 'Nvidia NIM'}
                </button>
              ))}
            </div>

            {/* Key input */}
            <div className="relative mb-2">
              <input
                type={showKeyValue ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  selectedProvider === 'GEMINI'
                    ? 'AIza… (from aistudio.google.com)'
                    : 'nvapi-… (from build.nvidia.com)'
                }
                className="no-drag w-full rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2.5 pr-10 text-[12px] text-white/80 placeholder-white/20 outline-none transition focus:border-accent/50 focus:ring-1 focus:ring-accent/20"
              />
              <button
                type="button"
                onClick={() => setShowKeyValue((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-white/25 hover:text-white/60 transition"
                aria-label={showKeyValue ? 'Hide key' : 'Show key'}
              >
                {showKeyValue ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                ) : (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>

            {keyFeedback && (
              <p className={`mb-2 text-[11px] ${keyFeedback.isError ? 'text-red-400' : 'text-emerald-400'}`}>
                {keyFeedback.text}
              </p>
            )}

            <button
              type="button"
              onClick={() => void handleSaveKey()}
              disabled={isSavingKey || !apiKeyInput.trim()}
              className="w-full rounded-xl bg-white/08 py-2 text-[12px] font-medium text-white/70 transition hover:bg-white/12 hover:text-white/90 disabled:opacity-40"
            >
              {isSavingKey ? 'Saving…' : 'Save Key'}
            </button>

            <div className="mt-3 flex flex-col gap-1.5 text-[10px] text-white/25">
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-white/50 transition"
              >
                Get a free Gemini key →
              </a>
              <a
                href="https://build.nvidia.com"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-white/50 transition"
              >
                Get a free NIM key →
              </a>
            </div>
          </section>
        )}

        {/* Feature matrix */}
        <section className="px-4 py-4">
          <p className="mb-3 text-[10px] font-semibold uppercase tracking-widest text-white/30">
            Plan Features
          </p>
          <div className="space-y-2">
            {[
              { label: 'Real-time transcription', tiers: ['FREE', 'PLUS', 'PRO'] },
              { label: 'Basic speaker labels [Me / Meeting]', tiers: ['FREE', 'PLUS', 'PRO'] },
              { label: 'Copy raw transcript', tiers: ['FREE', 'PLUS', 'PRO'] },
              { label: 'Meeting Copilot (hosted AI)', tiers: ['PLUS', 'PRO'] },
              { label: 'Executive Summary (.md export)', tiers: ['PLUS', 'PRO'] },
              { label: 'Advanced speaker diarization', tiers: ['PRO'] },
              { label: 'Screen context (multimodal AI)', tiers: ['PRO'] },
              { label: '1-click Slack sync', tiers: ['PRO'] },
            ].map(({ label, tiers }) => {
              const unlocked = tiers.includes(tier);
              return (
                <div key={label} className="flex items-center gap-2.5">
                  <span className={`text-[11px] ${unlocked ? 'text-white/55' : 'text-white/20'}`}>
                    {unlocked ? '✓' : '·'}
                  </span>
                  <span className={`text-[11px] ${unlocked ? 'text-white/70' : 'text-white/25 line-through'}`}>
                    {label}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Footer */}
      <div className="shrink-0 border-t border-white/[0.06] px-4 py-3 text-center">
        <p className="text-[10px] text-white/20">PulseScribe v0.1.0 · support@pulsescribe.app</p>
      </div>
    </div>
  );
}
