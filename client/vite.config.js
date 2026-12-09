import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// The dashboard calls the API at /api on its own origin; Vite forwards those requests
// to the server at API_PROXY_TARGET (client/.env). Same origin = the login cookie
// (httpOnly, SameSite=Strict) and the live updates (EventSource) work without CORS.
// `vite build` does not need it: in production the server serves the built files itself.
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.API_PROXY_TARGET;
  if (!target && command === 'serve' && mode !== 'test') {
    throw new Error('API_PROXY_TARGET is not set: copy client/.env.example to client/.env');
  }
  const proxy = target ? { '/api': { target, changeOrigin: true } } : undefined;

  return {
    plugins: [react()],
    server: { port: 5173, proxy },
    preview: { port: 4173, proxy },
    test: { environment: 'node' },
  };
});
