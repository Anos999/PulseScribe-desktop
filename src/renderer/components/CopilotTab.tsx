import React, { useState, useRef, useEffect, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';
import type { ChatMessage, LocalApiKeyConfig, UserTier } from '@shared/types';
import { streamChatCompletion, generateExecutiveSummary, syncToSlack } from '../services/aiService';
import { UpgradeModal } from './UpgradeModal';

interface CopilotTabProps {
  tier: UserTier;
  fullTranscriptText: string;
  accessToken: string | null;
  localApiKeyConfig: LocalApiKeyConfig | null;
  slackWebhookUrl: string | null;
}

type ModalType = 'snapshot_upgrade' | 'summary_upgrade' | 'slack_upgrade' | null;

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Custom react-markdown component map — maps each Markdown node type to a
 * Tailwind-styled element that fits the dark PulseScribe UI. All components
 * use the `prose-dark` design tokens defined in index.css.
 */
const markdownComponents: Components = {
  h1: ({ children }) => (
    <h1 className="mb-1 mt-3 text-[14px] font-semibold text-white/90 first:mt-0">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-1 mt-3 border-b border-white/[0.06] pb-1 text-[13px] font-semibold text-white/85 first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mb-0.5 mt-2 text-[12px] font-semibold italic text-white/75 first:mt-0">
      {children}
    </h3>
  ),
  p: ({ children }) => (
    <p className="mb-1.5 text-[13px] leading-relaxed text-white/80 last:mb-0">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="mb-1.5 ml-3 list-disc space-y-0.5 text-[13px] text-white/75">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-1.5 ml-3 list-decimal space-y-0.5 text-[13px] text-white/75">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => (
    <strong className="font-semibold text-white/92">{children}</strong>
  ),
  em: ({ children }) => <em className="italic text-white/70">{children}</em>,
  code: ({ children, className }) => {
    // react-markdown passes `className="language-xxx"` for fenced code blocks.
    // Inline code has no className.
    const isBlock = Boolean(className);
    if (isBlock) {
      return (
        <pre className="my-2 overflow-x-auto rounded-lg bg-white/[0.05] p-3 ring-1 ring-white/[0.07]">
          <code className="font-mono text-[11px] leading-relaxed text-white/80">{children}</code>
        </pre>
      );
    }
    return (
      <code className="rounded bg-white/[0.07] px-1 py-0.5 font-mono text-[11px] text-white/80 ring-1 ring-white/[0.06]">
        {children}
      </code>
    );
  },
  blockquote: ({ children }) => (
    <blockquote className="my-1.5 border-l-2 border-accent/50 pl-3 text-[12px] italic text-white/55">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-2 border-white/[0.08]" />,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-accent underline underline-offset-2 transition hover:text-accent-hover"
    >
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg ring-1 ring-white/[0.08]">
      <table className="w-full text-[12px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-white/[0.05]">{children}</thead>,
  th: ({ children }) => (
    <th className="px-3 py-2 text-left font-semibold text-white/70">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-t border-white/[0.06] px-3 py-1.5 text-white/65">{children}</td>
  ),
};

interface AssistantMessageContentProps {
  content: string;
  isStreaming: boolean;
}

function AssistantMessageContent({
  content,
  isStreaming,
}: AssistantMessageContentProps): React.ReactElement {
  return (
    <div className={isStreaming ? 'cursor-blink' : ''}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {content}
      </ReactMarkdown>
    </div>
  );
}

export function CopilotTab({
  tier,
  fullTranscriptText,
  accessToken,
  localApiKeyConfig,
  slackWebhookUrl: _slackWebhookUrl,
}: CopilotTabProps): React.ReactElement {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [pendingImageDataUrl, setPendingImageDataUrl] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeModal, setActiveModal] = useState<ModalType>(null);
  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    type: 'info' | 'error' | 'success';
  } | null>(null);
  const [lastSummaryMarkdown, setLastSummaryMarkdown] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Auto-scroll to bottom on new content
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages]);

  // Auto-resize textarea up to 120px
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 120)}px`;
  }, [inputValue]);

  const showStatus = useCallback(
    (text: string, type: 'info' | 'error' | 'success', durationMs = 4000) => {
      setStatusMessage({ text, type });
      window.setTimeout(() => setStatusMessage(null), durationMs);
    },
    []
  );

  const handleSnapContext = useCallback(async () => {
    if (tier !== 'PRO') {
      setActiveModal('snapshot_upgrade');
      return;
    }
    const result = await window.pulseAPI.captureDesktopSnapshot();
    if (result.success && result.dataUrl) {
      setPendingImageDataUrl(result.dataUrl);
      showStatus('Screen captured — included in your next message.', 'success');
    } else {
      showStatus(result.errorMessage ?? 'Screenshot failed.', 'error');
    }
  }, [tier, showStatus]);

  const handleSendMessage = useCallback(async () => {
    const trimmedInput = inputValue.trim();
    if (!trimmedInput || isStreaming) return;

    const userMessage: ChatMessage = {
      id: generateId(),
      role: 'user',
      content: trimmedInput,
      createdAtMs: Date.now(),
      ...(pendingImageDataUrl ? { imageDataUrl: pendingImageDataUrl } : {}),
    };

    const assistantMessageId = generateId();
    const assistantPlaceholder: ChatMessage = {
      id: assistantMessageId,
      role: 'assistant',
      content: '',
      createdAtMs: Date.now(),
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMessage, assistantPlaceholder]);
    setInputValue('');
    setPendingImageDataUrl(null);
    setIsStreaming(true);
    abortControllerRef.current = new AbortController();

    await streamChatCompletion({
      tier,
      messages: [...messages, userMessage],
      meetingContext: fullTranscriptText || 'No transcript available yet.',
      ...(userMessage.imageDataUrl ? { imageDataUrl: userMessage.imageDataUrl } : {}),
      ...(accessToken ? { accessToken } : {}),
      ...(localApiKeyConfig ? { localApiKeyConfig } : {}),
      onToken: (token: string) => {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantMessageId
              ? { ...msg, content: msg.content + token }
              : msg
          )
        );
      },
      onComplete: () => {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantMessageId ? { ...msg, isStreaming: false } : msg
          )
        );
        setIsStreaming(false);
        abortControllerRef.current = null;
      },
      onError: (errorMessage: string) => {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantMessageId
              ? { ...msg, content: `⚠️ ${errorMessage}`, isStreaming: false }
              : msg
          )
        );
        setIsStreaming(false);
        abortControllerRef.current = null;
      },
    });
  }, [inputValue, isStreaming, pendingImageDataUrl, messages, tier, fullTranscriptText, accessToken, localApiKeyConfig]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        void handleSendMessage();
      }
    },
    [handleSendMessage]
  );

  const handleGenerateSummary = useCallback(async () => {
    if (tier === 'FREE') {
      setActiveModal('summary_upgrade');
      return;
    }
    if (!fullTranscriptText) {
      showStatus('No transcript to summarize yet. Start recording first.', 'info');
      return;
    }
    showStatus('Generating executive summary…', 'info', 30000);
    const result = await generateExecutiveSummary(tier, fullTranscriptText, accessToken ?? undefined);
    if (!result.success || !result.markdown) {
      showStatus(result.errorMessage ?? 'Summary generation failed.', 'error');
      return;
    }
    setLastSummaryMarkdown(result.markdown);
    const date = new Date().toISOString().slice(0, 10);
    const exportResult = await window.pulseAPI.exportMarkdown(
      `PulseScribe_Summary_${date}`,
      result.markdown
    );
    if (exportResult.success && exportResult.data) {
      showStatus(`✓ Summary saved to: ${exportResult.data}`, 'success', 7000);
    } else {
      showStatus('✓ Summary generated. Export path unavailable.', 'success');
    }
  }, [tier, fullTranscriptText, accessToken, showStatus]);

  const handleSyncSlack = useCallback(async () => {
    if (tier !== 'PRO') {
      setActiveModal('slack_upgrade');
      return;
    }
    if (!lastSummaryMarkdown) {
      showStatus('Generate an executive summary first, then sync to Slack.', 'info');
      return;
    }
    showStatus('Syncing to Slack…', 'info', 15000);
    const result = await syncToSlack(accessToken ?? undefined, lastSummaryMarkdown);
    if (result.success) {
      showStatus('✓ Summary posted to Slack.', 'success');
    } else {
      showStatus(result.errorMessage ?? 'Slack sync failed.', 'error');
    }
  }, [tier, lastSummaryMarkdown, accessToken, showStatus]);

  const handleClearChat = useCallback(() => {
    if (isStreaming && abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setMessages([]);
    setIsStreaming(false);
    setLastSummaryMarkdown(null);
  }, [isStreaming]);

  const handleOpenUpgrade = useCallback(() => {
    window.open('https://pulsescribe.app/pricing');
  }, []);

  return (
    <div className="flex h-full flex-col">
      {/* ── Action bar ──────────────────────────────────────────────────── */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-white/[0.06] px-3 py-2">
        <span className="mr-auto text-[11px] font-medium uppercase tracking-widest text-white/40">
          Copilot
        </span>

        {/* Summary button */}
        <button
          type="button"
          onClick={() => void handleGenerateSummary()}
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] transition ${
            tier === 'FREE'
              ? 'cursor-not-allowed text-white/25'
              : 'text-white/60 hover:bg-white/06 hover:text-white/90'
          }`}
          title={tier === 'FREE' ? 'Upgrade to Plus to unlock' : 'Generate Executive Summary'}
        >
          {tier === 'FREE' && (
            <svg width="9" height="10" viewBox="0 0 9 10" fill="currentColor" className="shrink-0">
              <rect x="1" y="4" width="7" height="6" rx="1" />
              <path d="M2.5 4V3a2 2 0 0 1 4 0v1" stroke="currentColor" strokeWidth="1.2" fill="none" />
            </svg>
          )}
          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H2a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1z" />
            <line x1="4" y1="6" x2="12" y2="6" />
            <line x1="4" y1="9" x2="10" y2="9" />
          </svg>
          Summary
        </button>

        {/* Slack button */}
        <button
          type="button"
          onClick={() => void handleSyncSlack()}
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] transition ${
            tier !== 'PRO'
              ? 'cursor-not-allowed text-white/25'
              : 'text-white/60 hover:bg-white/06 hover:text-white/90'
          }`}
          title={tier !== 'PRO' ? 'Upgrade to Pro to unlock' : 'Sync to Slack'}
        >
          {tier !== 'PRO' && (
            <svg width="9" height="10" viewBox="0 0 9 10" fill="currentColor" className="shrink-0">
              <rect x="1" y="4" width="7" height="6" rx="1" />
              <path d="M2.5 4V3a2 2 0 0 1 4 0v1" stroke="currentColor" strokeWidth="1.2" fill="none" />
            </svg>
          )}
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14.5 10c-.83 0-1.5-.67-1.5-1.5v-5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5v5c0 .83-.67 1.5-1.5 1.5z"/>
            <path d="M20.5 10H19V8.5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/>
            <path d="M9.5 14c.83 0 1.5.67 1.5 1.5v5c0 .83-.67 1.5-1.5 1.5S8 21.33 8 20.5v-5c0-.83.67-1.5 1.5-1.5z"/>
            <path d="M3.5 14H5v1.5c0 .83-.67 1.5-1.5 1.5S2 16.33 2 15.5 2.67 14 3.5 14z"/>
            <path d="M14 14.5c0-.83.67-1.5 1.5-1.5h5c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5h-5c-.83 0-1.5-.67-1.5-1.5z"/>
            <path d="M15.5 19H14v1.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5-.67-1.5-1.5-1.5z"/>
            <path d="M10 9.5C10 8.67 9.33 8 8.5 8h-5C2.67 8 2 8.67 2 9.5S2.67 11 3.5 11h5c.83 0 1.5-.67 1.5-1.5z"/>
            <path d="M8.5 5H10V3.5C10 2.67 9.33 2 8.5 2S7 2.67 7 3.5 7.67 5 8.5 5z"/>
          </svg>
          Slack
        </button>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={handleClearChat}
            className="rounded-md px-2 py-1 text-[11px] text-white/30 transition hover:bg-white/06 hover:text-white/60"
          >
            Clear
          </button>
        )}
      </div>

      {/* ── Message feed ────────────────────────────────────────────────── */}
      <div ref={scrollContainerRef} className="selectable flex-1 overflow-y-auto px-3 py-3">
        {messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.04]">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <div>
              <p className="text-[13px] font-medium text-white/40">Ask anything about the meeting</p>
              <p className="mt-1 text-[11px] text-white/20">
                &quot;What did the client say about the budget?&quot;
              </p>
            </div>
          </div>
        )}

        <div className="space-y-4">
          {messages.map((message) => (
            <div
              key={message.id}
              className={`flex flex-col gap-1.5 animate-fade-in ${
                message.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              {message.imageDataUrl && (
                <img
                  src={message.imageDataUrl}
                  alt="Screen context"
                  className="max-h-32 w-full rounded-lg object-cover opacity-80 ring-1 ring-white/10"
                />
              )}
              <div
                className={`max-w-[92%] rounded-2xl px-3 py-2.5 ${
                  message.role === 'user'
                    ? 'rounded-br-sm bg-accent/80 text-[13px] text-white'
                    : 'rounded-bl-sm bg-white/[0.07] text-white/85'
                }`}
              >
                {message.role === 'assistant' ? (
                  <AssistantMessageContent
                    content={message.content || (message.isStreaming ? ' ' : '…')}
                    isStreaming={message.isStreaming ?? false}
                  />
                ) : (
                  <span className="leading-relaxed">{message.content}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Status bar ──────────────────────────────────────────────────── */}
      {statusMessage && (
        <div
          className={`mx-3 mb-2 rounded-lg px-3 py-2 text-[11px] ${
            statusMessage.type === 'error'
              ? 'border border-red-500/20 bg-red-500/10 text-red-400'
              : statusMessage.type === 'success'
              ? 'border border-emerald-500/20 bg-emerald-500/10 text-emerald-400'
              : 'border border-white/08 bg-white/05 text-white/50'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* ── Pending image preview ────────────────────────────────────────── */}
      {pendingImageDataUrl && (
        <div className="mx-3 mb-2 flex items-center gap-2 rounded-lg border border-indigo-500/20 bg-indigo-500/10 px-3 py-2">
          <img
            src={pendingImageDataUrl}
            alt="Pending screen context"
            className="h-8 w-12 rounded object-cover"
          />
          <span className="flex-1 text-[11px] text-indigo-300">Screen context attached</span>
          <button
            type="button"
            onClick={() => setPendingImageDataUrl(null)}
            className="text-[11px] text-indigo-400 transition hover:text-indigo-200"
          >
            Remove
          </button>
        </div>
      )}

      {/* ── Input row ────────────────────────────────────────────────────── */}
      <div className="shrink-0 border-t border-white/[0.06] p-3">
        <div className="flex items-end gap-2 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 transition-all focus-within:border-accent/50 focus-within:ring-1 focus-within:ring-accent/20">
          {/* Snap context (👁 eye) button */}
          <button
            type="button"
            onClick={() => void handleSnapContext()}
            title={tier === 'PRO' ? 'Capture screen context' : 'Upgrade to Pro to capture screen context'}
            className={`mb-0.5 shrink-0 rounded-md p-1 transition ${
              tier === 'PRO'
                ? 'text-white/40 hover:bg-white/08 hover:text-white/80'
                : 'cursor-not-allowed text-white/20'
            }`}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>

          <textarea
            ref={textareaRef}
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about the meeting…"
            rows={1}
            disabled={isStreaming}
            className="no-drag max-h-[120px] min-h-[22px] flex-1 resize-none bg-transparent text-[13px] text-white/85 placeholder-white/25 outline-none disabled:opacity-50"
          />

          <button
            type="button"
            onClick={() => void handleSendMessage()}
            disabled={!inputValue.trim() || isStreaming}
            aria-label="Send message"
            className="mb-0.5 shrink-0 rounded-lg bg-accent p-1.5 text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-30"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="22" y1="2" x2="11" y2="13" />
              <polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
          </button>
        </div>

        {tier === 'FREE' && !localApiKeyConfig && (
          <p className="mt-2 text-center text-[10px] text-white/25">
            Add a Gemini or NIM key in Settings to enable AI chat
          </p>
        )}
      </div>

      {/* ── Paywall modals ───────────────────────────────────────────────── */}
      <UpgradeModal
        isOpen={activeModal === 'snapshot_upgrade'}
        title="Pro feature: Screen Context"
        description="Let the AI see your screen — charts, slide decks, code, shared documents — and answer questions about what's visible right now."
        ctaLabel="Upgrade to Pro (₹1,999/mo)"
        onClose={() => setActiveModal(null)}
        onUpgradeClick={() => { handleOpenUpgrade(); setActiveModal(null); }}
      />
      <UpgradeModal
        isOpen={activeModal === 'summary_upgrade'}
        title="Plus feature: Executive Summary"
        description="Generate a clean Markdown summary of the entire meeting with key decisions, action items, and speaker highlights — exported to a .md file instantly."
        ctaLabel="Upgrade to Plus (₹799/mo)"
        onClose={() => setActiveModal(null)}
        onUpgradeClick={() => { handleOpenUpgrade(); setActiveModal(null); }}
      />
      <UpgradeModal
        isOpen={activeModal === 'slack_upgrade'}
        title="Pro feature: Sync to Slack"
        description="Post the meeting summary directly to your team's Slack workspace with one click. Keeps everyone in the loop without copy-pasting."
        ctaLabel="Upgrade to Pro (₹1,999/mo)"
        onClose={() => setActiveModal(null)}
        onUpgradeClick={() => { handleOpenUpgrade(); setActiveModal(null); }}
      />
    </div>
  );
}
