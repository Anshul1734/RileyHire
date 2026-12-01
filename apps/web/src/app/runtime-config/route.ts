/** Browser-visible settings read at runtime, so the same image works in every environment. */
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({
    // socket.io connects straight to the API (WebSocket upgrades are not proxied through Next).
    realtimeUrl: process.env.API_PUBLIC_URL ?? 'http://localhost:4000',
  });
}
