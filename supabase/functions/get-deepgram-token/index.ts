/**
 * Legacy endpoint disabled after moving transcription to the metered
 * Deepgram WebSocket proxy. Deploy this response before releasing clients
 * that connect through the proxy so old clients cannot bypass server quotas.
 */
Deno.serve(async () => {
  return new Response(
    JSON.stringify({ error: 'Direct transcription tokens are no longer issued.' }),
    {
      status: 410,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    }
  );
});
