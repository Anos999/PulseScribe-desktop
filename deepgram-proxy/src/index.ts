interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  DEEPGRAM_API_KEY: string;
  SESSIONS: DurableObjectNamespace;
}

interface SupabaseUser {
  id: string;
}

interface SessionResult {
  allowed?: boolean;
  reason?: string;
  tier?: 'FREE' | 'PLUS' | 'PRO';
  usedMinutes?: number;
  startedAt?: string;
  active?: boolean;
  continue?: boolean;
  billedMinutes?: number;
}

interface SessionRecord {
  userId: string;
  sessionId: string;
  startedAt: string;
}

interface ActiveSession extends SessionRecord {
  client: WebSocket;
  upstream: WebSocket;
  closing: boolean;
}

const DEEPGRAM_LISTEN_URL = 'https://api.deepgram.com/v1/listen';
const HEARTBEAT_INTERVAL_MS = 60_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIXED_PARAMETERS: Record<string, string> = {
  model: 'nova-2',
  encoding: 'linear16',
  sample_rate: '16000',
  channels: '1',
  interim_results: 'true',
  punctuate: 'true',
  smart_format: 'true',
};

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export function isAllowedListenQuery(params: URLSearchParams, tier: string): boolean {
  for (const [name, value] of params) {
    const values = params.getAll(name);
    if (values.length !== 1) return false;
    if (name === 'diarize') {
      if (value !== 'true' || tier !== 'PRO') return false;
      continue;
    }
    if (!(name in FIXED_PARAMETERS) || FIXED_PARAMETERS[name] !== value) return false;
  }

  return Object.entries(FIXED_PARAMETERS).every(([name, value]) => params.get(name) === value);
}

async function authenticateUser(request: Request, env: Env): Promise<SupabaseUser | null> {
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ') || authorization.length <= 7) return null;

  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: authorization,
    },
  });
  if (!response.ok) return null;

  const user = (await response.json()) as SupabaseUser;
  return typeof user.id === 'string' && UUID_PATTERN.test(user.id) ? user : null;
}

async function callSupabaseRpc<T>(
  env: Env,
  functionName: string,
  body: Record<string, unknown>
): Promise<T> {
  const response = await fetch(
    `${env.SUPABASE_URL}/rest/v1/rpc/${functionName}`,
    {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  if (!response.ok) {
    throw new Error(`Supabase RPC ${functionName} failed with status ${response.status}.`);
  }
  return (await response.json()) as T;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== '/v1/listen') {
      return jsonResponse({ error: 'Not found.' }, 404);
    }
    if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return jsonResponse({ error: 'A WebSocket upgrade is required.' }, 426);
    }

    let user: SupabaseUser | null;
    try {
      user = await authenticateUser(request, env);
    } catch (error) {
      console.error('[deepgram-proxy] Supabase authentication request failed:', error);
      return jsonResponse({ error: 'Authentication is temporarily unavailable.' }, 503);
    }
    if (!user) return jsonResponse({ error: 'A valid signed-in session is required.' }, 401);

    const headers = new Headers(request.headers);
    headers.set('x-pulsescribe-user-id', user.id);
    headers.delete('authorization');
    const sessionId = env.SESSIONS.idFromName(user.id);
    return env.SESSIONS.get(sessionId).fetch(
      new Request(request.url, { method: 'GET', headers })
    );
  },
};

export class DeepgramSession {
  private active: ActiveSession | null = null;

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return jsonResponse({ error: 'A WebSocket upgrade is required.' }, 426);
    }

    const userId = request.headers.get('x-pulsescribe-user-id');
    if (!userId || !UUID_PATTERN.test(userId)) {
      return jsonResponse({ error: 'Invalid authenticated user context.' }, 401);
    }

    const sessionId = crypto.randomUUID();
    let start: SessionResult;
    try {
      start = await callSupabaseRpc<SessionResult>(
        this.env,
        'start_deepgram_transcription_session',
        { p_user_id: userId, p_session_id: sessionId }
      );
    } catch (error) {
      console.error('[deepgram-proxy] Failed to start metered session:', error);
      return jsonResponse({ error: 'Transcription authorization is temporarily unavailable.' }, 503);
    }

    if (!start.allowed) {
      const status = start.reason === 'free_limit_reached' ? 429 : 409;
      return jsonResponse(
        {
          error:
            start.reason === 'free_limit_reached'
              ? 'The free transcription limit has been reached.'
              : 'A transcription session is already active.',
          usedMinutes: start.usedMinutes,
          limitMinutes: start.reason === 'free_limit_reached' ? 120 : undefined,
        },
        status
      );
    }

    const incomingUrl = new URL(request.url);
    if (!isAllowedListenQuery(incomingUrl.searchParams, start.tier ?? 'FREE')) {
      await this.finishSession(userId, sessionId, false);
      return jsonResponse({ error: 'Unsupported transcription options.' }, 400);
    }

    const upstreamUrl = new URL(DEEPGRAM_LISTEN_URL);
    upstreamUrl.search = incomingUrl.search;

    let upstreamResponse: Response;
    try {
      upstreamResponse = await fetch(upstreamUrl, {
        headers: {
          Authorization: `Token ${this.env.DEEPGRAM_API_KEY}`,
          Upgrade: 'websocket',
        },
      });
    } catch (error) {
      console.error('[deepgram-proxy] Failed to connect to Deepgram:', error);
      await this.finishSession(userId, sessionId, false);
      return jsonResponse({ error: 'Could not connect to transcription service.' }, 502);
    }

    const upstream = upstreamResponse.webSocket;
    if (upstreamResponse.status !== 101 || !upstream) {
      console.error('[deepgram-proxy] Deepgram rejected the WebSocket upgrade:', upstreamResponse.status);
      await this.finishSession(userId, sessionId, false);
      return jsonResponse({ error: 'Transcription service rejected the connection.' }, 502);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.binaryType = 'arraybuffer';
    upstream.binaryType = 'arraybuffer';
    server.accept({ allowHalfOpen: true });
    upstream.accept({ allowHalfOpen: true });

    const active: ActiveSession = {
      userId,
      sessionId,
      startedAt: start.startedAt ?? new Date().toISOString(),
      client: server,
      upstream,
      closing: false,
    };
    this.active = active;
    await this.state.storage.put<SessionRecord>('activeSession', {
      userId,
      sessionId,
      startedAt: active.startedAt,
    });
    await this.state.storage.setAlarm(Date.now() + HEARTBEAT_INTERVAL_MS);

    server.addEventListener('message', (event) => {
      this.forwardMessage(active, upstream, event.data);
    });
    upstream.addEventListener('message', (event) => {
      this.forwardMessage(active, server, event.data);
    });
    server.addEventListener('close', (event) => {
      void this.closeSession(active, event.code, event.reason, true);
    });
    upstream.addEventListener('close', (event) => {
      void this.closeSession(active, event.code, event.reason, true);
    });
    server.addEventListener('error', () => {
      void this.closeSession(active, 1011, 'Transcription proxy error', true);
    });
    upstream.addEventListener('error', () => {
      void this.closeSession(active, 1011, 'Transcription provider error', true);
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async alarm(): Promise<void> {
    const stored = await this.state.storage.get<SessionRecord>('activeSession');
    if (!stored) return;

    const active = this.active;
    if (!active || active.sessionId !== stored.sessionId) {
      await this.finishSession(stored.userId, stored.sessionId, true);
      await this.state.storage.delete('activeSession');
      return;
    }

    try {
      const result = await this.billSession(active, false);
      if (!result.active || !result.continue) {
        await this.closeSession(active, 4001, 'Free transcription limit reached', false);
        return;
      }
      await this.state.storage.setAlarm(Date.now() + HEARTBEAT_INTERVAL_MS);
    } catch (error) {
      console.error('[deepgram-proxy] Metering failed; closing transcription session:', error);
      await this.closeSession(active, 1011, 'Usage metering unavailable', true);
    }
  }

  private forwardMessage(active: ActiveSession, target: WebSocket, data: unknown): void {
    if (active.closing || target.readyState !== WebSocket.OPEN) return;
    if (data instanceof Blob) {
      void data.arrayBuffer().then((buffer) => {
        if (!active.closing && target.readyState === WebSocket.OPEN) target.send(buffer);
      });
      return;
    }
    if (typeof data === 'string' || data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      target.send(data);
    }
  }

  private async billSession(active: ActiveSession, finalize: boolean): Promise<SessionResult> {
    return callSupabaseRpc<SessionResult>(
      this.env,
      'bill_deepgram_transcription_session',
      {
        p_user_id: active.userId,
        p_session_id: active.sessionId,
        p_finalize: finalize,
        p_ended_at: finalize ? new Date().toISOString() : null,
      }
    );
  }

  private async finishSession(
    userId: string,
    sessionId: string,
    chargeElapsedTime: boolean
  ): Promise<void> {
    await callSupabaseRpc<SessionResult>(
      this.env,
      'bill_deepgram_transcription_session',
      {
        p_user_id: userId,
        p_session_id: sessionId,
        p_finalize: true,
        p_ended_at: chargeElapsedTime ? new Date().toISOString() : new Date(0).toISOString(),
      }
    );
  }

  private async closeSession(
    active: ActiveSession,
    code: number,
    reason: string,
    chargeElapsedTime: boolean
  ): Promise<void> {
    if (active.closing) return;
    active.closing = true;

    try {
      await this.finishSession(active.userId, active.sessionId, chargeElapsedTime);
      await this.state.storage.delete('activeSession');
      await this.state.storage.deleteAlarm();
    } catch (error) {
      console.error('[deepgram-proxy] Failed to finalize metered session:', error);
      await this.state.storage.setAlarm(Date.now() + HEARTBEAT_INTERVAL_MS);
    }

    if (active.upstream.readyState < WebSocket.CLOSING) {
      active.upstream.close(code, reason);
    }
    if (active.client.readyState < WebSocket.CLOSING) {
      active.client.close(code, reason);
    }
    if (this.active === active) this.active = null;
  }
}
