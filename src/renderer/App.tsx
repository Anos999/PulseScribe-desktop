import React, { useState, useCallback, useEffect } from 'react';
import { TitleBar } from './components/TitleBar';
import { LiveScribeTab } from './components/LiveScribeTab';
import { CopilotTab } from './components/CopilotTab';
import { SettingsPanel } from './components/SettingsPanel';
import { OnboardingFlow } from './components/OnboardingFlow';
import { FreeTierPaywall } from './components/FreeTierPaywall';
import { useAuth } from './hooks/useAuth';
import { useCaptureState } from './hooks/useCaptureState';
import { useTranscript } from './hooks/useTranscript';
import { useUsageTimer } from './hooks/useUsageTimer';

const ONBOARDING_COMPLETE_KEY = 'pulsescribe_onboarding_v1';

type ActiveTab = 'scribe' | 'copilot';

export function App(): React.ReactElement {
  const [activeTab, setActiveTab] = useState<ActiveTab>('scribe');
  const [showSettings, setShowSettings] = useState(false);
  const [captureErrorMessage, setCaptureErrorMessage] = useState<string | null>(null);

  // Onboarding: shown once to new users who haven't set up a key or signed in.
  // Stored in sessionStorage so it only shows once per app session, not on every
  // tab reload in dev mode. A real persistence layer could use electron-store.
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState<boolean>(() => {
    return sessionStorage.getItem(ONBOARDING_COMPLETE_KEY) === 'true';
  });

  const handleCompleteOnboarding = useCallback(() => {
    sessionStorage.setItem(ONBOARDING_COMPLETE_KEY, 'true');
    setHasCompletedOnboarding(true);
  }, []);

  const { auth, login, logout, saveLocalApiKey, clearError } = useAuth();

  // If the user signs in successfully (via onboarding or elsewhere), mark
  // onboarding complete so we never show it again this session.
  useEffect(() => {
    if (auth.isAuthenticated && !hasCompletedOnboarding) {
      handleCompleteOnboarding();
    }
  }, [auth.isAuthenticated, hasCompletedOnboarding, handleCompleteOnboarding]);

  const { captureState, startCapture, stopCapture, elapsedSeconds } = useCaptureState(
    auth.tier,
    auth.accessToken
  );
  const { segments, interimSegment, fullTranscriptText, clearTranscript } = useTranscript();

  // ── Task 4: Free Tier 120-minute usage gate ──────────────────────────────
  const usage = useUsageTimer(auth.tier);

  const handleStartCapture = useCallback(async () => {
    setCaptureErrorMessage(null);
    const result = await startCapture();
    if (!result.success) {
      setCaptureErrorMessage(result.errorMessage ?? 'Failed to start audio capture.');
    }
    return result;
  }, [startCapture]);

  const handleStopCapture = useCallback(async () => {
    setCaptureErrorMessage(null);
    await stopCapture();
  }, [stopCapture]);

  const handleCopyTranscript = useCallback(() => {
    if (!fullTranscriptText) return;
    void navigator.clipboard.writeText(fullTranscriptText);
  }, [fullTranscriptText]);

  const handleTabChange = useCallback((tab: ActiveTab) => {
    setActiveTab(tab);
    if (auth.errorMessage) clearError();
  }, [auth.errorMessage, clearError]);

  // Show a minimal loading screen while the session restoration check runs
  // (max 3.5 s, see useAuth). Avoids flickering FREE-tier UI before we know
  // if the user is actually Pro/Plus.
  if (auth.isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-surface">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/20">
          <span className="text-lg font-bold text-accent">P</span>
        </div>
        <div className="flex items-center gap-2">
          {[0, 150, 300].map((delay) => (
            <span
              key={delay}
              className="h-1.5 w-1.5 rounded-full bg-accent/50"
              style={{ animation: `pulse 1.2s ease-in-out ${delay}ms infinite` }}
            />
          ))}
        </div>
      </div>
    );
  }

  // Show onboarding to new FREE users who have not saved a key and have not
  // signed in. Authenticated users skip onboarding entirely.
  const shouldShowOnboarding =
    !auth.isLoading &&
    !auth.isAuthenticated &&
    !auth.localApiKeyConfig &&
    !hasCompletedOnboarding;

  if (shouldShowOnboarding) {
    return (
      <div className="relative flex h-screen flex-col overflow-hidden bg-surface">
        <TitleBar isCapturing={false} elapsedSeconds={0} />
        <div className="flex-1 overflow-y-auto">
          <OnboardingFlow
            onComplete={handleCompleteOnboarding}
            onSaveLocalApiKey={saveLocalApiKey}
            onLogin={login}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-screen flex-col overflow-hidden bg-surface">
      {/* Title bar — always visible */}
      <TitleBar
        isCapturing={captureState.isCapturing}
        elapsedSeconds={elapsedSeconds}
      />

      {/* Tab navigation */}
      <div className="flex shrink-0 items-center gap-0.5 border-b border-white/[0.06] px-3 pt-1">
        <button
          type="button"
          onClick={() => handleTabChange('scribe')}
          className={`relative rounded-t-lg px-3 py-2 text-[12px] font-medium transition-colors ${
            activeTab === 'scribe'
              ? 'text-white/90'
              : 'text-white/35 hover:text-white/60'
          }`}
        >
          Live Scribe
          {activeTab === 'scribe' && (
            <span className="absolute bottom-0 left-3 right-3 h-[2px] rounded-full bg-accent" />
          )}
        </button>

        <button
          type="button"
          onClick={() => handleTabChange('copilot')}
          className={`relative rounded-t-lg px-3 py-2 text-[12px] font-medium transition-colors ${
            activeTab === 'copilot'
              ? 'text-white/90'
              : 'text-white/35 hover:text-white/60'
          }`}
        >
          Meeting Copilot
          {activeTab === 'copilot' && (
            <span className="absolute bottom-0 left-3 right-3 h-[2px] rounded-full bg-accent" />
          )}
        </button>

        {/* Settings gear — pushed to the right */}
        <button
          type="button"
          onClick={() => setShowSettings(true)}
          aria-label="Settings"
          className="ml-auto mb-1 flex h-7 w-7 items-center justify-center rounded-lg text-white/30 transition hover:bg-white/06 hover:text-white/70"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
      </div>

      {/* Tab content — fills remaining height */}
      <div className="relative min-h-0 flex-1">
        {/* Live Scribe — kept mounted so transcript never resets on tab switch */}
        <div className={`absolute inset-0 ${activeTab === 'scribe' ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}>
          <LiveScribeTab
            segments={segments}
            interimSegment={interimSegment}
            isCapturing={captureState.isCapturing}
            tier={auth.tier}
            onStartCapture={handleStartCapture}
            onStopCapture={handleStopCapture}
            onCopyTranscript={handleCopyTranscript}
            onClearTranscript={clearTranscript}
            captureErrorMessage={captureErrorMessage}
            minutesUsed={usage.minutesUsed}
            limitMinutes={usage.limitMinutes}
            isLimitReached={usage.isLimitReached}
          />
        </div>

        {/* Meeting Copilot — kept mounted to preserve chat history on tab switch */}
        <div className={`absolute inset-0 ${activeTab === 'copilot' ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}>
          <CopilotTab
            tier={auth.tier}
            fullTranscriptText={fullTranscriptText}
            accessToken={auth.accessToken}
            localApiKeyConfig={auth.localApiKeyConfig}
            slackWebhookUrl={auth.slackWebhookUrl}
          />
        </div>

        {/* ── Task 4: Free Tier paywall overlay ─────────────────────────────
            Rendered on top of BOTH tabs when the 120-min limit is reached.
            Blocks all interaction — the user must upgrade to continue. */}
        {usage.isLimitReached && (
          <FreeTierPaywall
            minutesUsed={usage.minutesUsed}
            limitMinutes={usage.limitMinutes}
            stripeProLink={usage.stripeProLink}
            stripePlusLink={usage.stripePlusLink}
            clientReferenceId={auth.userId}
            onSignIn={() => setShowSettings(true)}
          />
        )}
      </div>

      {/* Settings overlay */}
      {showSettings && (
        <SettingsPanel
          tier={auth.tier}
          email={auth.email}
          isAuthenticated={auth.isAuthenticated}
          localApiKeyConfig={auth.localApiKeyConfig}
          onLogin={login}
          onLogout={logout}
          onSaveLocalApiKey={saveLocalApiKey}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
