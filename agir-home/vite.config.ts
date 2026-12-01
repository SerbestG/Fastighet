import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Artefakten är en enda fil: bilderna bakas in i den.
  build: { target: 'es2020', sourcemap: false, assetsInlineLimit: process.env.VITE_ROUTER === 'hash' ? 400000 : 4096 },
  server: { host: true },
});
