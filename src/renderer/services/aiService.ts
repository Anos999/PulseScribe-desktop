/**
 * PulseScribe — AI Routing Service
 *
 * Centralizes the "Conditional AI Routing" logic described in the spec:
 *  - FREE tier: requests go directly from the renderer to the user's own
 *    Gemini or Nvidia NIM endpoint, using their locally stored BYOK key.
 *    A client-side token-bucket throttle prevents free users from hammering
 *    their own free-tier quota into a hard rate-limit ban.
 *  - PLUS / PRO tier: requests are streamed through our Supabase Edge
 *    Function, which holds the real provider secret server-side.
 */

import type { AIProvider, ChatMessage, LocalApiKeyConfig, UserTier } from '../../shared/types';

const SUPABASE_FUNCTIONS_URL = import.meta.env.VITE_SUPABASE_FUNCTIONS_URL ?? '';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const NVIDIA_NIM_API_BASE = 'https://integrate.api.nvidia.com/v1/chat/completions';

const GEMINI_MODEL = 'gemini-1.5-flash';
const NIM_MODEL = 'meta/llama3-70b-instruct';

// ---------------------------------------------------------------------------
// Client-side throttle (token bucket) — protects Free/BYOK users from
// accidentally tripping their own provider's rate limits during rapid-fire
// chat usage in a live meeting.
// ---------------------------------------------------------------------------

class TokenBucketThrottle {
  private tokens: number;
  private readonly capacity: number;
  private readonly refillIntervalMs: number;
  private lastRefillTimestamp: number;

  constructor(capacity: number, refillIntervalMs: number) {
    this.capacity = capacity;
    this.tokens = capacity;
    this.refillIntervalMs = refillIntervalMs;
    this.lastRefillTimestamp = Date.now();
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefillTimestamp;
    if (elapsed >= this.refillIntervalMs) {
      const intervalsElapsed = Math.floor(elapsed / this.refillIntervalMs);
      this.tokens = Math.min(this.capacity, this.tokens + intervalsElapsed);
      this.lastRefillTimestamp = now;
    }
  }

  public tryConsume(): boolean {
    this.refill();
    if (this.tokens > 0) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }

  public msUntilNextToken(): number {
    this.refill();
    if (this.tokens > 0) return 0;
    const elapsed = Date.now() - this.lastRefillTimestamp;
    return Math.max(0, this.refillIntervalMs - elapsed);
  }
}

// Allow 8 requests per rolling 60-second window for Free tier BYOK usage.
const freeTierThrottle = new TokenBucketThrottle(8, 7500);

export class RateLimitError extends Error {
  constructor(public readonly retryAfterMs: number) {
    super(`Client-side rate limit reached. Retry in ${Math.ceil(retryAfterMs / 1000)}s.`);
    this.name = 'RateLimitError';
  }
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export interface StreamChatParams {
  tier: UserTier;
  messages: ChatMessage[];
  meetingContext: string;
  imageDataUrl?: string;
  accessToken?: string;
  localApiKeyConfig?: LocalApiKeyConfig;
  onToken: (tokenText: string) => void;
  onComplete: () => void;
  onError: (errorMessage: string) => void;
}

export async function streamChatCompletion(params: StreamChatParams): Promise<void> {
  const { tier } = params;

  try {
    if (tier === 'FREE') {
      await streamFromLocalProvider(params);
    } else {
      await streamFromSupabaseEdge(params);
    }
  } catch (error) {
    if (error instanceof RateLimitError) {
      params.onError(error.message);
    } else {
      params.onError(error instanceof Error ? error.message : 'AI request failed unexpectedly.');
    }
  }
}

// ---------------------------------------------------------------------------
// FREE tier — direct BYOK calls
// ---------------------------------------------------------------------------

async function streamFromLocalProvider(params: StreamChatParams): Promise<void> {
  const { localApiKeyConfig, messages, meetingContext, imageDataUrl, onToken, onComplete, onError } =
    params;

  if (!localApiKeyConfig || !localApiKeyConfig.apiKey) {
    onError('No local API key configured. Open Settings to add your free Gemini or NIM key.');
    return;
  }

  if (!freeTierThrottle.tryConsume()) {
    throw new RateLimitError(freeTierThrottle.msUntilNextToken());
  }

  if (localApiKeyConfig.provider === 'GEMINI') {
    await streamFromGemini(localApiKeyConfig.apiKey, messages, meetingContext, imageDataUrl, onToken, onComplete, onError);
  } else {
    await streamFromNvidiaNim(localApiKeyConfig.apiKey, messages, meetingContext, imageDataUrl, onToken, onComplete, onError);
  }
}

async function streamFromGemini(
  apiKey: string,
  messages: ChatMessage[],
  meetingContext: string,
  imageDataUrl: string | undefined,
  onToken: (text: string) => void,
  onComplete: () => void,
  onError: (message: string) => void
): Promise<void> {
  const lastUserMessage = messages[messages.length - 1];

  const userParts: Array<Record<string, unknown>> = [
    { text: `Meeting transcript context:\n${meetingContext}\n\nUser question: ${lastUserMessage.content}` },
  ];

  if (imageDataUrl) {
    const [, base64Data] = imageDataUrl.split(',');
    userParts.push({
      inline_data: {
        mime_type: 'image/png',
        data: base64Data,
      },
    });
  }

  const requestBody = {
    contents: [
      {
        role: 'user',
        parts: userParts,
      },
    ],
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 1024,
    },
  };

  const url = `${GEMINI_API_BASE}/${GEMINI_MODEL}:streamGenerateContent?alt=sse&key=${apiKey}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok || !response.body) {
    const errorBody = await response.text().catch(() => 'Unknown Gemini error.');
    onError(`Gemini API error (${response.status}): ${errorBody}`);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const jsonText = line.slice(6).trim();
        if (!jsonText) continue;

        try {
          const parsed = JSON.parse(jsonText);
          const candidateText: string | undefined =
            parsed?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (candidateText) {
            onToken(candidateText);
          }
        } catch {
          // Partial JSON line at a chunk boundary — safe to skip, the next
          // read() call will append the remainder and we'll parse it then.
        }
      }
    }
    onComplete();
  } catch (streamError) {
    onError(streamError instanceof Error ? streamError.message : 'Gemini stream interrupted.');
  } finally {
    reader.releaseLock();
  }
}

async function streamFromNvidiaNim(
  apiKey: string,
  messages: ChatMessage[],
  meetingContext: string,
  imageDataUrl: string | undefined,
  onToken: (text: string) => void,
  onComplete: () => void,
  onError: (message: string) => void
): Promise<void> {
  const lastUserMessage = messages[messages.length - 1];

  const systemPrompt = `You are a helpful AI meeting copilot. Use the following live transcript context to answer questions accurately and concisely.\n\nTranscript:\n${meetingContext}`;

  const userContent = imageDataUrl
    ? `${lastUserMessage.content}\n\n[Note: NIM text models cannot process the attached image directly. Describe what you can answer from the transcript context.]`
    : lastUserMessage.content;

  const requestBody = {
    model: NIM_MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
    temperature: 0.4,
    max_tokens: 1024,
    stream: true,
  };

  const response = await fetch(NVIDIA_NIM_API_BASE, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok || !response.body) {
    const errorBody = await response.text().catch(() => 'Unknown NIM error.');
    onError(`Nvidia NIM API error (${response.status}): ${errorBody}`);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const jsonText = line.slice(6).trim();
        if (jsonText === '[DONE]') continue;
        if (!jsonText) continue;

        try {
          const parsed = JSON.parse(jsonText);
          const deltaText: string | undefined = parsed?.choices?.[0]?.delta?.content;
          if (deltaText) {
            onToken(deltaText);
          }
        } catch {
          // Skip unparseable partial chunk; will resolve on next read.
        }
      }
    }
    onComplete();
  } catch (streamError) {
    onError(streamError instanceof Error ? streamError.message : 'NIM stream interrupted.');
  } finally {
    reader.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// PLUS / PRO tier — hosted Supabase Edge Function
// ---------------------------------------------------------------------------

async function streamFromSupabaseEdge(params: StreamChatParams): Promise<void> {
  const { accessToken, messages, meetingContext, imageDataUrl, onToken, onComplete, onError } =
    params;

  if (!accessToken) {
    onError('Your session has expired. Please sign in again.');
    return;
  }

  if (!SUPABASE_FUNCTIONS_URL) {
    onError('Hosted AI endpoint is not configured for this build.');
    return;
  }

  const lastUserMessage = messages[messages.length - 1];

  const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/meeting-copilot-chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      message: lastUserMessage.content,
      meetingContext,
      imageDataUrl: imageDataUrl ?? null,
      conversationHistory: messages.slice(0, -1).map((message) => ({
        role: message.role,
        content: message.content,
      })),
    }),
  });

  if (!response.ok || !response.body) {
    if (response.status === 401) {
      onError('Your session has expired. Please sign in again.');
      return;
    }
    if (response.status === 429) {
      onError('You are sending messages too quickly. Please wait a moment.');
      return;
    }
    const errorBody = await response.text().catch(() => 'Unknown server error.');
    onError(`Hosted AI error (${response.status}): ${errorBody}`);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const jsonText = line.slice(6).trim();
        if (jsonText === '[DONE]') continue;
        if (!jsonText) continue;

        try {
          const parsed = JSON.parse(jsonText);
          if (parsed.token) {
            onToken(parsed.token as string);
          }
        } catch {
          // Skip unparseable partial chunk.
        }
      }
    }
    onComplete();
  } catch (streamError) {
    onError(streamError instanceof Error ? streamError.message : 'Hosted AI stream interrupted.');
  } finally {
    reader.releaseLock();
  }
}

export async function generateExecutiveSummary(
  tier: UserTier,
  fullTranscript: string,
  accessToken: string | undefined
): Promise<{ success: boolean; markdown: string | null; errorMessage: string | null }> {
  if (tier === 'FREE') {
    return {
      success: false,
      markdown: null,
      errorMessage: 'Executive summaries require a Plus or Pro subscription.',
    };
  }

  if (!accessToken) {
    return { success: false, markdown: null, errorMessage: 'Session expired. Please sign in again.' };
  }

  if (!SUPABASE_FUNCTIONS_URL) {
    return {
      success: false,
      markdown: null,
      errorMessage: 'Hosted AI endpoint is not configured for this build.',
    };
  }

  try {
    const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/generate-summary`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ transcript: fullTranscript }),
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => 'Unknown server error.');
      return {
        success: false,
        markdown: null,
        errorMessage: `Summary generation failed (${response.status}): ${errorBody}`,
      };
    }

    const data = (await response.json()) as { markdown: string };
    return { success: true, markdown: data.markdown, errorMessage: null };
  } catch (error) {
    return {
      success: false,
      markdown: null,
      errorMessage: error instanceof Error ? error.message : 'Unknown error generating summary.',
    };
  }
}

export async function syncToSlack(
  accessToken: string | undefined,
  markdownSummary: string
): Promise<{ success: boolean; errorMessage: string | null }> {
  if (!accessToken) {
    return { success: false, errorMessage: 'Session expired. Please sign in again.' };
  }

  if (!SUPABASE_FUNCTIONS_URL) {
    return { success: false, errorMessage: 'Hosted AI endpoint is not configured for this build.' };
  }

  try {
    const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/sync-slack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ markdown: markdownSummary }),
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => 'Unknown server error.');
      return { success: false, errorMessage: `Slack sync failed (${response.status}): ${errorBody}` };
    }

    return { success: true, errorMessage: null };
  } catch (error) {
    return {
      success: false,
      errorMessage: error instanceof Error ? error.message : 'Unknown error syncing to Slack.',
    };
  }
}

export function isProviderSupported(provider: string): provider is AIProvider {
  return provider === 'GEMINI' || provider === 'NVIDIA_NIM';
}
