import React, { useState, useCallback } from 'react';
import type { AIProvider, LocalApiKeyConfig } from '@shared/types';

interface OnboardingFlowProps {
  onComplete: () => void;
  onSaveLocalApiKey: (
    config: LocalApiKeyConfig
  ) => Promise<{ success: boolean; errorMessage: string | null }>;
  onLogin: () => Promise<void>;
}

type OnboardingStep = 'welcome' | 'choose_path' | 'byok_setup' | 'done';

const STEP_COUNT = 3;

function StepIndicator({ current, total }: { current: number; total: number }): React.ReactElement {
  return (
    <div className="flex items-center justify-center gap-1.5">
      {Array.from({ length: total }).map((_, i) => (
        <span
          key={i}
          className={`h-1 rounded-full transition-all duration-300 ${
            i < current
              ? 'w-4 bg-accent'
              : i === current
              ? 'w-6 bg-accent'
              : 'w-1.5 bg-white/15'
          }`}
        />
      ))}
    </div>
  );
}

export function OnboardingFlow({
  onComplete,
  onSaveLocalApiKey,
  onLogin,
}: OnboardingFlowProps): React.ReactElement {
  const [step, setStep] = useState<OnboardingStep>('welcome');
  const [selectedProvider, setSelectedProvider] = useState<AIProvider>('GEMINI');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const stepIndex: Record<OnboardingStep, number> = {
    welcome: 0,
    choose_path: 1,
    byok_setup: 2,
    done: 3,
  };

  const handleSaveKey = useCallback(async () => {
    if (!apiKeyInput.trim()) {
      setErrorMessage('Please enter your API key.');
      return;
    }
    setIsSaving(true);
    setErrorMessage(null);
    const result = await onSaveLocalApiKey({
      provider: selectedProvider,
      apiKey: apiKeyInput.trim(),
    });
    setIsSaving(false);
    if (result.success) {
      setStep('done');
    } else {
      setErrorMessage(result.errorMessage ?? 'Failed to save key.');
    }
  }, [apiKeyInput, selectedProvider, onSaveLocalApiKey]);

  const handleLogin = useCallback(async () => {
    setIsLoggingIn(true);
    await onLogin();
    // Auth state change fires via IPC — App.tsx detects it and re-evaluates
    // whether to show onboarding. We mark onboarding complete optimistically.
    setIsLoggingIn(false);
    onComplete();
  }, [onLogin, onComplete]);

  if (step === 'welcome') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-6 px-6 text-center animate-fade-in">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/15 ring-1 ring-accent/30">
          <span className="text-3xl font-black text-accent">P</span>
        </div>
        <div>
          <h1 className="text-[18px] font-bold tracking-tight text-white/95">
            Welcome to PulseScribe
          </h1>
          <p className="mt-2 text-[13px] leading-relaxed text-white/50">
            Your AI meeting assistant. Transcribes and answers questions about your calls in real
            time.
          </p>
        </div>
        <div className="w-full space-y-2">
          <div className="flex items-start gap-3 rounded-xl bg-white/[0.04] px-4 py-3 text-left">
            <span className="mt-0.5 text-base">🎙️</span>
            <div>
              <p className="text-[12px] font-medium text-white/80">Live transcription</p>
              <p className="text-[11px] text-white/40">Captures mic + system audio simultaneously</p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-xl bg-white/[0.04] px-4 py-3 text-left">
            <span className="mt-0.5 text-base">🤖</span>
            <div>
              <p className="text-[12px] font-medium text-white/80">Meeting Copilot</p>
              <p className="text-[11px] text-white/40">Ask anything about what was just said</p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-xl bg-white/[0.04] px-4 py-3 text-left">
            <span className="mt-0.5 text-base">🔒</span>
            <div>
              <p className="text-[12px] font-medium text-white/80">Private by default</p>
              <p className="text-[11px] text-white/40">All processing stays on your machine (Free tier)</p>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setStep('choose_path')}
          className="w-full rounded-xl bg-accent py-3 text-[14px] font-semibold text-white shadow-glow transition hover:bg-accent-hover"
        >
          Get Started →
        </button>
        <StepIndicator current={stepIndex[step]} total={STEP_COUNT} />
      </div>
    );
  }

  if (step === 'choose_path') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-5 px-6 animate-fade-in">
        <div className="text-center">
          <h2 className="text-[16px] font-bold text-white/95">How would you like to use PulseScribe?</h2>
          <p className="mt-1.5 text-[12px] text-white/45">You can always change this later in Settings</p>
        </div>

        {/* Free / BYOK path */}
        <button
          type="button"
          onClick={() => setStep('byok_setup')}
          className="group w-full rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 text-left transition hover:border-accent/30 hover:bg-accent/[0.06]"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.06] text-lg">
                🔑
              </div>
              <div>
                <p className="text-[13px] font-semibold text-white/85">Free — Bring Your Own Key</p>
                <p className="text-[11px] text-white/40">Use your free Gemini or NIM API key</p>
              </div>
            </div>
            <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] text-white/40">$0/mo</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {['Real-time transcription', 'Basic speaker labels', 'Copy transcript'].map((f) => (
              <span key={f} className="rounded bg-white/[0.05] px-2 py-0.5 text-[10px] text-white/40">
                ✓ {f}
              </span>
            ))}
          </div>
        </button>

        {/* Plus / Pro path (sign in) */}
        <button
          type="button"
          onClick={() => void handleLogin()}
          disabled={isLoggingIn}
          className="group w-full rounded-2xl border border-accent/25 bg-accent/[0.06] p-4 text-left transition hover:border-accent/50 hover:bg-accent/[0.10] disabled:opacity-50"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 text-lg">
                ⚡
              </div>
              <div>
                <p className="text-[13px] font-semibold text-white/90">
                  {isLoggingIn ? 'Opening browser…' : 'Sign in for Plus or Pro'}
                </p>
                <p className="text-[11px] text-white/45">Hosted AI, summaries, Slack sync</p>
              </div>
            </div>
            <span className="rounded-md bg-accent/15 px-2 py-0.5 text-[10px] text-accent">from ₹799/mo</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {['Hosted AI Copilot', 'Executive Summaries', 'Advanced diarization', 'Slack sync'].map(
              (f) => (
                <span key={f} className="rounded bg-accent/[0.08] px-2 py-0.5 text-[10px] text-accent/70">
                  ✓ {f}
                </span>
              )
            )}
          </div>
        </button>

        <StepIndicator current={stepIndex[step]} total={STEP_COUNT} />
      </div>
    );
  }

  if (step === 'byok_setup') {
    return (
      <div className="flex h-full flex-col justify-center gap-5 px-6 animate-fade-in">
        <div>
          <button
            type="button"
            onClick={() => setStep('choose_path')}
            className="mb-3 flex items-center gap-1 text-[11px] text-white/35 transition hover:text-white/65"
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="10 14 4 8 10 2" />
            </svg>
            Back
          </button>
          <h2 className="text-[15px] font-bold text-white/95">Add your AI key</h2>
          <p className="mt-1 text-[12px] leading-relaxed text-white/45">
            Your key is encrypted and stored locally using your OS keychain. It never leaves your
            machine.
          </p>
        </div>

        {/* Provider picker */}
        <div className="flex rounded-xl bg-white/[0.04] p-1">
          {(['GEMINI', 'NVIDIA_NIM'] as AIProvider[]).map((provider) => (
            <button
              key={provider}
              type="button"
              onClick={() => { setSelectedProvider(provider); setErrorMessage(null); }}
              className={`flex-1 rounded-lg py-2 text-[12px] font-medium transition ${
                selectedProvider === provider
                  ? 'bg-white/10 text-white/90'
                  : 'text-white/35 hover:text-white/60'
              }`}
            >
              {provider === 'GEMINI' ? '✦ Gemini Flash' : '⬡ Nvidia NIM'}
            </button>
          ))}
        </div>

        {/* Key input */}
        <div className="relative">
          <input
            type={showKey ? 'text' : 'password'}
            value={apiKeyInput}
            onChange={(e) => { setApiKeyInput(e.target.value); setErrorMessage(null); }}
            placeholder={
              selectedProvider === 'GEMINI'
                ? 'AIza… — get free key at aistudio.google.com'
                : 'nvapi-… — get free key at build.nvidia.com'
            }
            className="no-drag w-full rounded-xl border border-white/[0.08] bg-white/[0.04] px-4 py-3 pr-11 text-[13px] text-white/85 placeholder-white/20 outline-none transition focus:border-accent/40 focus:ring-1 focus:ring-accent/20"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-white/25 transition hover:text-white/60"
            aria-label={showKey ? 'Hide key' : 'Show key'}
          >
            {showKey ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
              </svg>
            )}
          </button>
        </div>

        {errorMessage && (
          <p className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-[11px] text-red-400">
            {errorMessage}
          </p>
        )}

        <button
          type="button"
          onClick={() => void handleSaveKey()}
          disabled={isSaving || !apiKeyInput.trim()}
          className="w-full rounded-xl bg-accent py-3 text-[13px] font-semibold text-white shadow-glow transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isSaving ? 'Saving securely…' : 'Save & Continue →'}
        </button>

        <button
          type="button"
          onClick={onComplete}
          className="text-center text-[11px] text-white/25 transition hover:text-white/50"
        >
          Skip for now — I&apos;ll add a key later
        </button>

        <StepIndicator current={stepIndex[step]} total={STEP_COUNT} />
      </div>
    );
  }

  // step === 'done'
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 px-6 text-center animate-fade-in">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 ring-1 ring-emerald-500/25">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </div>
      <div>
        <h2 className="text-[16px] font-bold text-white/95">You&apos;re all set!</h2>
        <p className="mt-2 text-[12px] leading-relaxed text-white/50">
          Your API key is saved securely. Start a meeting, press{' '}
          <span className="font-medium text-white/70">⏺ Start Recording</span>, and PulseScribe will
          begin transcribing.
        </p>
      </div>
      <div className="w-full rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-4 text-left">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-white/30">Quick tips</p>
        <ul className="space-y-2 text-[12px] text-white/55">
          <li>🎙️ Make sure to allow microphone access when prompted</li>
          <li>🖥️ For system audio, allow screen recording in macOS System Settings</li>
          <li>💬 Switch to <span className="text-white/75">Meeting Copilot</span> to ask questions mid-call</li>
          <li>⚙️ Open <span className="text-white/75">Settings</span> anytime to change your key or upgrade</li>
        </ul>
      </div>
      <button
        type="button"
        onClick={onComplete}
        className="w-full rounded-xl bg-accent py-3 text-[14px] font-semibold text-white shadow-glow transition hover:bg-accent-hover"
      >
        Open PulseScribe
      </button>
    </div>
  );
}
