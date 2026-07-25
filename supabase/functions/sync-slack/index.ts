/**
 * PulseScribe — Supabase Edge Function: sync-slack
 *
 * PRO-only endpoint. Reads the user's `slack_webhook_url` from their
 * `profiles` row (never trusting the client to supply it directly) and
 * POSTs the meeting summary to their Slack workspace via Incoming Webhooks.
 *
 * Why server-side? The Slack webhook URL is a secret — anyone with it can
 * post to that channel. Storing it in the DB and reading it here means it
 * never has to leave the server even though the client triggers the sync.
 *
 * Deploy:  supabase functions deploy sync-slack
 * Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const MAX_SLACK_TEXT_CHARS = 3000;

interface RequestBody {
  markdown: string;
}

interface ProfileRow {
  tier: string;
  slack_webhook_url: string | null;
}

/**
 * Converts the Markdown executive summary into a Slack Block Kit payload.
 * Slack doesn't render Markdown natively in the same way, so we do a
 * lightweight conversion to mrkdwn format (Slack's own subset).
 */
function markdownToSlackBlocks(markdown: string): object {
  const truncated =
    markdown.length > MAX_SLACK_TEXT_CHARS
      ? markdown.slice(0, MAX_SLACK_TEXT_CHARS) + '\n\n_[content truncated — see full export]_'
      : markdown;

  // Convert Markdown headings to bold mrkdwn, strip # prefix
  const slackText = truncated
    .replace(/^# (.+)$/gm, '*$1*')
    .replace(/^## (.+)$/gm, '*$1*')
    .replace(/^### (.+)$/gm, '_$1_')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/^---$/gm, '─────────────────');

  return {
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: '📋 PulseScribe Meeting Summary',
          emoji: true,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: slackText,
        },
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `Sent via *PulseScribe* · ${new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}`,
          },
        ],
      },
    ],
  };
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

  // ── Auth & tier check ───────────────────────────────────────────────────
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
    .select('tier, slack_webhook_url')
    .eq('id', userData.user.id)
    .single<ProfileRow>();

  if (profileError || !profile) {
    return new Response(JSON.stringify({ error: 'Could not load user profile.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (profile.tier !== 'PRO') {
    return new Response(
      JSON.stringify({ error: 'Slack sync requires a Pro subscription.' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }

  if (!profile.slack_webhook_url) {
    return new Response(
      JSON.stringify({
        error:
          'No Slack webhook URL is configured for your account. ' +
          'Add one in your PulseScribe dashboard at pulsescribe.app/dashboard.',
      }),
      { status: 422, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // Validate the webhook URL is actually a Slack URL — prevents SSRF if the
  // DB value were ever tampered with.
  const webhookUrl = profile.slack_webhook_url;
  if (
    !webhookUrl.startsWith('https://hooks.slack.com/services/') &&
    !webhookUrl.startsWith('https://hooks.slack.com/workflows/')
  ) {
    console.error('[sync-slack] Invalid webhook URL format for user:', userData.user.id);
    return new Response(
      JSON.stringify({ error: 'Stored Slack webhook URL is invalid. Please reconfigure it.' }),
      { status: 422, headers: { 'Content-Type': 'application/json' } }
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

  if (!body.markdown || typeof body.markdown !== 'string' || body.markdown.trim().length < 10) {
    return new Response(
      JSON.stringify({ error: 'markdown field is required and cannot be empty.' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // ── POST to Slack ───────────────────────────────────────────────────────
  const slackPayload = markdownToSlackBlocks(body.markdown);

  let slackResponse: Response;
  try {
    slackResponse = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(slackPayload),
    });
  } catch (fetchError) {
    console.error('[sync-slack] Failed to reach Slack webhook:', fetchError);
    return new Response(JSON.stringify({ error: 'Failed to reach Slack. Check your webhook URL.' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!slackResponse.ok) {
    const slackError = await slackResponse.text().catch(() => 'Unknown Slack error.');
    console.error('[sync-slack] Slack returned error:', slackResponse.status, slackError);
    return new Response(
      JSON.stringify({
        error: `Slack rejected the message (${slackResponse.status}): ${slackError}`,
      }),
      { status: 502, headers: { 'Content-Type': 'application/json' } }
    );
  }

  console.log(`[sync-slack] Successfully posted summary to Slack for user ${userData.user.id}`);

  return new Response(JSON.stringify({ success: true }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
});
