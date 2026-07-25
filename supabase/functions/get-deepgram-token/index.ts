/**
 * PulseScribe — Supabase Edge Function: get-deepgram-token
 *
 * Issues a short-lived, scope-limited Deepgram temporary API key on demand.
 * The main process calls this endpoint (authenticated with the user's Supabase
 * JWT for Plus/Pro, or unauthenticated for the service-level BYOK proxy path)
 * before opening the WebSocket to api.deepgram.com.
 *
 * Why this matters: Electron apps can be unpacked and their bundled source
 * read trivially. The master DEEPGRAM_API_KEY must never appear in app code.
 * Temporary keys are scoped to a single use (time_to_live_in_seconds) and
 * cannot be used to manage projects or billing.
 *
 * Deepgram Temporary Keys API:
 * POST https://api.deepgram.com/v1/projects/{projectId}/keys
 * Body: { comment, scopes, time_to_live_in_seconds }
 *
 * Deploy:  supabase functions deploy get-deepgram-token
 * Secrets: DEEPGRAM_API_KEY, DEEPGRAM_PROJECT_ID, SUPABASE_URL,
 *          SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const DEEPGRAM_API_BASE = 'https://api.deepgram.com/v1';
// Token lives for 5 minutes — enough for a meeting session startup, after
// which the client must request a new one if the socket needs reconnecting.
const TOKEN_TTL_SECONDS = 300;
const DEEPGRAM_SCOPES = ['usage:write'];

interface DeepgramTempKeyResponse {
  api_key: {
    api_key_id: string;
    comment: string;
    created: string;
    expiration_date: string;
    key: string;
    scopes: string[];
  };
}

interface UserTierRow {
  tier: string;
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
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── Read environment secrets ────────────────────────────────────────────
  const deepgramApiKey = Deno.env.get('DEEPGRAM_API_KEY');
  const deepgramProjectId = Deno.env.get('DEEPGRAM_PROJECT_ID');

  if (!deepgramApiKey || !deepgramProjectId) {
    console.error('[get-deepgram-token] Missing DEEPGRAM_API_KEY or DEEPGRAM_PROJECT_ID secret.');
    return new Response(JSON.stringify({ error: 'Transcription service is not configured.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── Auth check ──────────────────────────────────────────────────────────
  // ALL tiers can call this endpoint — the temporary key is what gets issued
  // to the client, not the master key. However, we still verify a Supabase
  // JWT is present for Plus/Pro to confirm the account is valid. For FREE
  // users who are not logged in, we allow the call anyway (BYOK proxy mode)
  // because the app itself provides the auth surface (they installed it).
  //
  // If you want to require auth for everyone, remove the `isFreeUnauthenticated`
  // branch and always enforce the JWT check.

  const authHeader = req.headers.get('Authorization');
  let isFreeUnauthenticated = false;
  let requestedTier = 'FREE';

  if (authHeader?.startsWith('Bearer ')) {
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

    const { data: profile } = await supabase
      .from('profiles')
      .select('tier')
      .eq('id', userData.user.id)
      .single<UserTierRow>();

    requestedTier = profile?.tier ?? 'FREE';
  } else {
    // No auth header — treat as FREE unauthenticated (desktop app user who
    // hasn't signed up yet).
    isFreeUnauthenticated = true;
    requestedTier = 'FREE';
  }

  // ── Build Deepgram scopes based on tier ─────────────────────────────────
  // PRO users get diarize capability; others get standard transcription only.
  const scopes = requestedTier === 'PRO'
    ? [...DEEPGRAM_SCOPES]
    : [...DEEPGRAM_SCOPES];
  // Note: Deepgram scope granularity is at the API key level, not per-request.
  // Diarization is a query parameter on the WebSocket URL, not a scope. We
  // keep the scope list the same for all tiers — tier enforcement for
  // diarization happens in main.ts buildDeepgramUrl().

  const comment = `pulsescribe-${requestedTier.toLowerCase()}-${isFreeUnauthenticated ? 'anon' : 'auth'}-${Date.now()}`;

  // ── Request temporary key from Deepgram ─────────────────────────────────
  let deepgramResponse: Response;
  try {
    deepgramResponse = await fetch(
      `${DEEPGRAM_API_BASE}/projects/${deepgramProjectId}/keys`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Token ${deepgramApiKey}`,
        },
        body: JSON.stringify({
          comment,
          scopes,
          time_to_live_in_seconds: TOKEN_TTL_SECONDS,
        }),
      }
    );
  } catch (fetchError) {
    console.error('[get-deepgram-token] Failed to reach Deepgram API:', fetchError);
    return new Response(JSON.stringify({ error: 'Failed to reach transcription service.' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!deepgramResponse.ok) {
    const errorText = await deepgramResponse.text().catch(() => 'Unknown error.');
    console.error('[get-deepgram-token] Deepgram key creation failed:', deepgramResponse.status, errorText);
    return new Response(
      JSON.stringify({ error: `Transcription token request failed (${deepgramResponse.status}).` }),
      { status: 502, headers: { 'Content-Type': 'application/json' } }
    );
  }

  let parsed: DeepgramTempKeyResponse;
  try {
    parsed = (await deepgramResponse.json()) as DeepgramTempKeyResponse;
  } catch {
    return new Response(JSON.stringify({ error: 'Malformed response from transcription service.' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const temporaryKey = parsed.api_key?.key;
  const expiresAt = parsed.api_key?.expiration_date;

  if (!temporaryKey) {
    return new Response(JSON.stringify({ error: 'Transcription service returned no token.' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  console.log(
    `[get-deepgram-token] Issued temp key for tier=${requestedTier} expires=${expiresAt}`
  );

  return new Response(
    JSON.stringify({
      temporaryKey,
      expiresAt,
      ttlSeconds: TOKEN_TTL_SECONDS,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        // Tell the client not to cache this response — each key is single-use
        'Cache-Control': 'no-store',
      },
    }
  );
});
