// Netlify Server entry: runs the existing Express + WebSocket backend (API routes and /ws/live).
// The server listens on process.env.PORT itself, so WebSocket upgrades are handled by `ws`.
// In production the CDN serves the built frontend from dist/, so only API routes run here.
// Under `netlify dev` path routing isn't applied, so the Vite middleware serves the frontend instead.
if (!process.env.NETLIFY_DEV) {
  process.env.RAFIQ_API_ONLY = '1';
}

await import('../../server.ts');

export const config = {
  path: ['/api/*', '/ws/*'],
};
