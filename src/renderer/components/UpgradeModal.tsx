import React from 'react';

interface UpgradeModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  ctaLabel: string;
  onClose: () => void;
  onUpgradeClick: () => void;
}

export function UpgradeModal({
  isOpen,
  title,
  description,
  ctaLabel,
  onClose,
  onUpgradeClick,
}: UpgradeModalProps): React.ReactElement | null {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upgrade-modal-title"
    >
      <div className="mx-4 w-full max-w-sm rounded-xl border border-white/10 bg-[#212121] p-6 shadow-2xl">
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-amber-500/15 text-xl">
          🔒
        </div>
        <h2 id="upgrade-modal-title" className="mb-2 text-base font-semibold text-white">
          {title}
        </h2>
        <p className="mb-6 text-sm leading-relaxed text-white/60">{description}</p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-white/70 transition hover:bg-white/5"
          >
            Not now
          </button>
          <button
            type="button"
            onClick={onUpgradeClick}
            className="flex-1 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-2 text-sm font-semibold text-black transition hover:from-amber-400 hover:to-orange-400"
          >
            {ctaLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
