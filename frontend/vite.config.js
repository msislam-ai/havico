import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    // In dev, /api is proxied to the Express server so no CORS setup is needed locally.
    proxy: { '/api': 'http://localhost:4000' },
  },
});
