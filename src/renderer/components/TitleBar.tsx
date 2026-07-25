import React from 'react';

interface TitleBarProps {
  isCapturing: boolean;
  elapsedSeconds: number;
}

function formatElapsed(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function TitleBar({ isCapturing, elapsedSeconds }: TitleBarProps): React.ReactElement {
  const handleMinimize = (): void => {
    window.pulseAPI.minimizeWindow();
  };

  const handleClose = (): void => {
    window.pulseAPI.closeWindow();
  };

  return (
    <div
      className="drag-region flex h-11 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#191919] px-3"
      role="banner"
    >
      {/* Left: logo + name */}
      <div className="no-drag flex items-center gap-2">
        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-accent text-[11px] font-bold text-white">
          P
        </div>
        <span className="text-[13px] font-semibold tracking-tight text-white/90">PulseScribe</span>
      </div>

      {/* Centre: recording status */}
      <div className="no-drag flex items-center gap-2">
        {isCapturing ? (
          <>
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
            </span>
            <span className="font-mono text-[11px] tabular-nums text-red-400">
              {formatElapsed(elapsedSeconds)}
            </span>
          </>
        ) : (
          <span className="text-[11px] text-white/25">● idle</span>
        )}
      </div>

      {/* Right: window controls */}
      <div className="no-drag flex items-center gap-1">
        <button
          type="button"
          onClick={handleMinimize}
          aria-label="Minimize"
          className="flex h-6 w-6 items-center justify-center rounded-md text-white/30 transition hover:bg-white/08 hover:text-white/70"
        >
          <svg width="10" height="2" viewBox="0 0 10 2" fill="currentColor">
            <rect width="10" height="2" rx="1" />
          </svg>
        </button>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close"
          className="flex h-6 w-6 items-center justify-center rounded-md text-white/30 transition hover:bg-red-500/20 hover:text-red-400"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <line x1="1.5" y1="1.5" x2="8.5" y2="8.5" />
            <line x1="8.5" y1="1.5" x2="1.5" y2="8.5" />
          </svg>
        </button>
      </div>
    </div>
  );
}
