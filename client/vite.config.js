import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// The dashboard calls the API at /api on its own origin; Vite forwards those requests
// to the server at API_PROXY_TARGET (client/.env). Same origin = the login cookie
// (httpOnly, SameSite=Strict) and the live updates (EventSource) work without CORS.
// `vite build` does not need it: in production the server serves the built files itself.
const fromHere = (path) => fileURLToPath(new URL(path, import.meta.url));

// Development: the form is at /complaint and the dashboard at /.
// In production the form is at / and the dashboard at a secret address (Server/src/routes/pages.routes.js)
const formAddress = {
  name: 'complaint-form-address',
  configureServer: (server) => {
    server.middlewares.use((req, res, next) => {
      if (/^\/complaint(\?|$)/.test(req.url)) req.url = req.url.replace('/complaint', '/complaint.html');
      next();
    });
  },
};

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.API_PROXY_TARGET;
  if (!target && command === 'serve' && mode !== 'test') {
    throw new Error('API_PROXY_TARGET is not set: copy client/.env.example to client/.env');
  }
  const proxy = target ? { '/api': { target, changeOrigin: true } } : undefined;

  return {
    plugins: [react(), formAddress],
    // Two pages: the dashboard and the public complaint form
    build: { rolldownOptions: { input: { index: fromHere('index.html'), complaint: fromHere('complaint.html') } } },
    // The form imports the server's pure validators
    server: { port: 5173, proxy, fs: { allow: [fromHere('.'), fromHere('../Server/src/services')] } },
    preview: { port: 4173, proxy },
    test: { environment: 'node' },
  };
});
