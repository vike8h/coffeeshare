const FALLBACK_ICE = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/ice') {
      const headers = {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      };

      if (!env.TURN_KEY_ID || !env.TURN_API_TOKEN) {
        return new Response(
          JSON.stringify({ iceServers: FALLBACK_ICE, turn: false }),
          { status: 200, headers }
        );
      }

      try {
        const res = await fetch(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.TURN_API_TOKEN}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ttl: 86400 }),
          }
        );

        if (!res.ok) {
          return new Response(
            JSON.stringify({ iceServers: FALLBACK_ICE, turn: false }),
            { status: 200, headers }
          );
        }

        const data = await res.json();
        const raw = data?.iceServers;
        const list = Array.isArray(raw) ? raw : raw ? [raw] : FALLBACK_ICE;

        return new Response(
          JSON.stringify({ iceServers: list, turn: true }),
          { status: 200, headers }
        );
      } catch {
        return new Response(
          JSON.stringify({ iceServers: FALLBACK_ICE, turn: false }),
          { status: 200, headers }
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};
