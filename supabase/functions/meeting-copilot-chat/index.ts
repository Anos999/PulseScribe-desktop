/**
 * PulseScribe — Supabase Edge Function: meeting-copilot-chat
 *
 * Authenticates the caller's Supabase JWT, verifies their tier is PLUS or
 * PRO, then streams a response from Groq's OpenAI-compatible endpoint back
 * to the renderer as Server-Sent Events.
 *
 * Deploy:  supabase functions deploy meeting-copilot-chat
 * Secrets: GROQ_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = 'qwen/qwen3.8-27b';
const MAX_COMPLETION_TOKENS = 1024;
const TEMPERATURE = 0.4;
const MAX_TRANSCRIPT_CHARS = 12000;

interface RequestBody {
  message: string;
  meetingContext: string;
  imageDataUrl: string | null;
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
}

interface GroqStreamChunk {
  choices: Array<{
    delta: { content?: string };
    finish_reason: string | null;
  }>;
}

Deno.serve(async (req: Request) => {
  // ── CORS preflight ──────────────────────────────────────────────────────
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
    });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), { status: 405 });
  }

  // ── Auth verification ───────────────────────────────────────────────────
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Missing Authorization header.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const userJwt = authHeader.slice(7);

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  );

  const { data: userData, error: authError } = await supabase.auth.getUser(userJwt);
  if (authError || !userData.user) {
    return new Response(JSON.stringify({ error: 'Invalid or expired token.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('tier')
    .eq('id', userData.user.id)
    .single<{ tier: string }>();

  if (profileError || !profile) {
    return new Response(JSON.stringify({ error: 'Could not load user profile.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (profile.tier === 'FREE') {
    return new Response(
      JSON.stringify({ error: 'This feature requires a Plus or Pro subscription.' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // ── Parse request body ──────────────────────────────────────────────────
  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!body.message || typeof body.message !== 'string') {
    return new Response(JSON.stringify({ error: 'message field is required.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── Build chat messages array ────────────────────────────────────────────
  const truncatedContext = (body.meetingContext ?? '').slice(-MAX_TRANSCRIPT_CHARS);

  const systemPrompt = `You are PulseScribe Copilot, an expert AI meeting assistant. You have access to a live transcript of the meeting the user is currently in. Answer questions accurately, concisely, and helpfully based on what has been said. If the answer is not in the transcript, say so clearly.

Live meeting transcript:
${truncatedContext || 'No transcript available yet — the meeting may just be starting.'}`;

  type ChatContent = string | Array<{ type: string; text?: string; image_url?: { url: string } }>;

  const messages: Array<{ role: string; content: ChatContent }> = [
    { role: 'system', content: systemPrompt },
    ...(body.conversationHistory ?? []).slice(-10),
  ];

  // For Pro users: if a screen snapshot was attached, use the vision model
  const isProWithImage = profile.tier === 'PRO' && body.imageDataUrl;
  const userContent: ChatContent = isProWithImage
    ? [
        { type: 'text', text: body.message },
        {
          type: 'image_url',
          image_url: { url: body.imageDataUrl as string },
        },
      ]
    : body.message;

  messages.push({ role: 'user', content: userContent });

  // ── Call Groq streaming API ──────────────────────────────────────────────
  const groqApiKey = Deno.env.get('GROQ_API_KEY');
  if (!groqApiKey) {
    console.error('[meeting-copilot-chat] Missing GROQ_API_KEY secret.');
    return new Response(JSON.stringify({ error: 'AI service is not configured.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const groqResponse = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${groqApiKey}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages,
      max_completion_tokens: MAX_COMPLETION_TOKENS,
      temperature: TEMPERATURE,
      stream: true,
    }),
  });

  if (!groqResponse.ok || !groqResponse.body) {
    const errorText = await groqResponse.text().catch(() => 'Unknown upstream error.');
    console.error('[meeting-copilot-chat] Groq error:', errorText);
    return new Response(
      JSON.stringify({ error: `AI provider error (${groqResponse.status}).` }),
      {
        status: groqResponse.status === 429 ? 429 : 502,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }

  // ── Stream the response back as SSE ────────────────────────────────────
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  (async () => {
    const reader = groqResponse.body!.getReader();
    let buffer = '';

    try {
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
            const chunk = JSON.parse(jsonText) as GroqStreamChunk;
            const token = chunk.choices[0]?.delta?.content;
            if (token) {
              const ssePayload = `data: ${JSON.stringify({ token })}\n\n`;
              await writer.write(encoder.encode(ssePayload));
            }
          } catch {
            // Incomplete JSON chunk at a stream boundary — skip safely.
          }
        }
      }

      await writer.write(encoder.encode('data: [DONE]\n\n'));
    } catch (streamError) {
      console.error('[meeting-copilot-chat] Groq stream relay error:', streamError);
    } finally {
      await writer.close().catch(() => null);
      reader.releaseLock();
    }
  })();

  return new Response(readable, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    },
  });
});
