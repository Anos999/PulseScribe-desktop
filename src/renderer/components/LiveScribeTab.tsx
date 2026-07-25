import React, { useEffect, useRef, useCallback } from 'react';
import type { TranscriptSegment, UserTier } from '@shared/types';
import { UsageBadge } from './FreeTierPaywall';

interface LiveScribeTabProps {
  segments: TranscriptSegment[];
  interimSegment: TranscriptSegment | null;
  isCapturing: boolean;
  tier: UserTier;
  onStartCapture: () => Promise<{ success: boolean; errorMessage: string | null }>;
  onStopCapture: () => Promise<void>;
  onCopyTranscript: () => void;
  onClearTranscript: () => void;
  captureErrorMessage: string | null;
  // ── Task 4: usage gate props ─────────────────────────────────────────────
  minutesUsed: number;
  limitMinutes: number;
  isLimitReached: boolean;
}

interface SpeakerBadgeProps {
  speaker: string;
  tier: UserTier;
}

const SPEAKER_COLORS: string[] = [
  'bg-indigo-500/20 text-indigo-300 ring-indigo-500/30',
  'bg-emerald-500/20 text-emerald-300 ring-emerald-500/30',
  'bg-amber-500/20 text-amber-300 ring-amber-500/30',
  'bg-rose-500/20 text-rose-300 ring-rose-500/30',
  'bg-sky-500/20 text-sky-300 ring-sky-500/30',
  'bg-violet-500/20 text-violet-300 ring-violet-500/30',
];

function getSpeakerColor(speaker: string): string {
  let hash = 0;
  for (let i = 0; i < speaker.length; i += 1) {
    hash = speaker.charCodeAt(i) + ((hash << 5) - hash);
  }
  return SPEAKER_COLORS[Math.abs(hash) % SPEAKER_COLORS.length];
}

function SpeakerBadge({ speaker, tier }: SpeakerBadgeProps): React.ReactElement {
  // FREE and PLUS only see [Me] vs [Meeting]; PRO sees exact speaker labels
  const displayLabel =
    tier === 'PRO'
      ? speaker
      : speaker === 'Me'
      ? 'Me'
      : 'Meeting';

  const colorClass = getSpeakerColor(displayLabel);

  return (
    <span
      className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ${colorClass}`}
    >
      {displayLabel}
    </span>
  );
}

function formatTimestamp(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function LiveScribeTab({
  segments,
  interimSegment,
  isCapturing,
  tier,
  onStartCapture,
  onStopCapture,
  onCopyTranscript,
  onClearTranscript,
  captureErrorMessage,
  minutesUsed,
  limitMinutes,
  isLimitReached,
}: LiveScribeTabProps): React.ReactElement {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isUserScrollingRef = useRef(false);
  const lastScrollTopRef = useRef(0);

  // Auto-scroll to bottom on new segments, unless the user has manually
  // scrolled up to read earlier content.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || isUserScrollingRef.current) return;
    container.scrollTop = container.scrollHeight;
  }, [segments, interimSegment]);

  const handleScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const { scrollTop, scrollHeight, clientHeight } = container;
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 80;
    isUserScrollingRef.current = !isNearBottom;
    lastScrollTopRef.current = scrollTop;
  }, []);

  const handleToggleCapture = useCallback(async () => {
    if (isCapturing) {
      await onStopCapture();
    } else {
      await onStartCapture();
    }
  }, [isCapturing, onStartCapture, onStopCapture]);

  const hasContent = segments.length > 0 || interimSegment !== null;

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] px-3 py-2">
        <span className="text-[11px] font-medium text-white/40 uppercase tracking-widest">
          Transcript
        </span>
        <div className="flex items-center gap-1.5">
          {/* Task 4: Usage badge — appears at 90+ minutes for FREE tier */}
          <UsageBadge
            minutesUsed={minutesUsed}
            limitMinutes={limitMinutes}
            isLimitReached={isLimitReached}
            tier={tier}
          />
          {hasContent && (
            <>
              <button
                type="button"
                onClick={onCopyTranscript}
                title="Copy raw transcript"
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-white/50 transition hover:bg-white/06 hover:text-white/80"
              >
                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="5" y="5" width="9" height="9" rx="1.5" />
                  <path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" />
                </svg>
                Copy
              </button>
              <button
                type="button"
                onClick={onClearTranscript}
                title="Clear transcript"
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-white/50 transition hover:bg-white/06 hover:text-white/80"
              >
                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3 6 5 6 13 6" />
                  <path d="M14 6l-1 8H3L2 6" />
                  <path d="M6 6V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2" />
                </svg>
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      {/* Scrollable transcript feed */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="selectable flex-1 overflow-y-auto px-3 py-3"
      >
        {!hasContent && !isCapturing && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.04]">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
            </div>
            <div>
              <p className="text-[13px] font-medium text-white/40">No transcript yet</p>
              <p className="mt-1 text-[11px] text-white/20">
                Press Record to start capturing audio
              </p>
            </div>
          </div>
        )}

        {!hasContent && isCapturing && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <div className="flex items-center gap-2">
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  className="h-1.5 w-1.5 rounded-full bg-indigo-400"
                  style={{ animation: `pulse 1.2s ease-in-out ${delay}ms infinite` }}
                />
              ))}
            </div>
            <p className="text-[12px] text-white/30">Listening for speech…</p>
          </div>
        )}

        {/* Finalized segments */}
        <div className="space-y-3">
          {segments.map((segment) => (
            <div key={segment.id} className="flex flex-col gap-1 animate-fade-in">
              <div className="flex items-center gap-2">
                <SpeakerBadge speaker={segment.speaker} tier={tier} />
                <span className="font-mono text-[10px] text-white/20">
                  {formatTimestamp(segment.timestampMs)}
                </span>
              </div>
              <p className="pl-0.5 text-[13px] leading-relaxed text-white/80">{segment.text}</p>
            </div>
          ))}

          {/* Interim / in-progress segment */}
          {interimSegment && (
            <div className="flex flex-col gap-1 opacity-50">
              <div className="flex items-center gap-2">
                <SpeakerBadge speaker={interimSegment.speaker} tier={tier} />
                <span className="font-mono text-[10px] text-white/20">
                  {formatTimestamp(interimSegment.timestampMs)}
                </span>
              </div>
              <p className="pl-0.5 text-[13px] italic leading-relaxed text-white/60">
                {interimSegment.text}
                <span className="ml-1 inline-block h-3 w-0.5 animate-pulse bg-indigo-400 align-middle" />
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Error display */}
      {captureErrorMessage && (
        <div className="mx-3 mb-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2">
          <p className="text-[11px] text-red-400">{captureErrorMessage}</p>
        </div>
      )}

      {/* ── Task 4: Record / Stop button — disabled when FREE limit reached ── */}
      <div className="shrink-0 border-t border-white/[0.06] p-3">
        {isLimitReached ? (
          /* Paywall state — button replaced with locked upgrade prompt */
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="w-full cursor-not-allowed rounded-xl bg-white/[0.04] py-2.5 text-[13px] font-semibold text-white/20 ring-1 ring-white/[0.06]"
            >
              🔒 Recording Unavailable
            </button>
            <p className="text-center text-[11px] text-white/30">
              Free Tier limit reached —{' '}
              <a
                href="https://pulsescribe.app/#pricing"
                target="_blank"
                rel="noopener noreferrer"
                className="text-indigo-400 underline transition hover:text-indigo-300"
              >
                upgrade to continue
              </a>
            </p>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void handleToggleCapture()}
            className={`w-full rounded-xl py-2.5 text-[13px] font-semibold transition-all duration-200 ${
              isCapturing
                ? 'bg-red-500/15 text-red-400 ring-1 ring-red-500/30 hover:bg-red-500/25'
                : 'bg-accent text-white shadow-glow hover:bg-accent-hover'
            }`}
          >
            {isCapturing ? '⏹ Stop Recording' : '⏺ Start Recording'}
          </button>
        )}
      </div>
    </div>
  );
}
