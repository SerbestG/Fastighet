import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { checkCloudTarget } from './cloud-guard.mjs';

export default defineConfig(({ command, mode }) => {
  // Fail closed: a build without an explicit, allowed Supabase target stops here (see cloud-guard.mjs).
  if (command === 'build') {
    const t = checkCloudTarget(loadEnv(mode, process.cwd(), 'VITE_'), process.env, mode);
    console.log(`Agir Home build → Supabase ${t.ref}${t.production ? ' (PRODUCTION)' : ''}`);
  }
  return {
    plugins: [react()],
    // Artefakten är en enda fil: bilderna bakas in i den.
    build: { target: 'es2020', sourcemap: false, assetsInlineLimit: process.env.VITE_ROUTER === 'hash' ? 400000 : 4096 },
    server: { host: true },
  };
});
