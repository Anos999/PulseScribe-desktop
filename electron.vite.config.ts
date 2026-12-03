/**
 * PulseScribe — electron-vite Configuration
 *
 * Replaces the old split vite.config.ts + tsc build pipeline with a unified
 * electron-vite config. Key additions over the previous config:
 *
 *  - `build.bytecode: true` on preload → V8 bytecode compilation
 *    hides source strings from anyone who unpacks the .asar archive.
 *    The renderer is intentionally excluded: bytecode requires Node's vm
 *    module which is unavailable in the browser context.
 *
 *  - preload `sandbox: false` is enforced at the BrowserWindow level in
 *    main.ts (see createMainWindow). electron-vite's bytecode pipeline
 *    requires this because compiled .jsc files are loaded via Node's
 *    vm.Script, which is incompatible with the renderer sandbox.
 *
 * NOTE: `build.bytecode` compiles .js output to .jsc and writes a tiny
 * loader stub. The output paths and entry points remain identical to the
 * previous tsc-only build so electron-builder.yml needs no changes.
 */

import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  // ── Main Process ────────────────────────────────────────────────────────
  main: {
    define: {
      __PULSESCRIBE_SUPABASE_URL__: JSON.stringify(
        process.env.PULSESCRIBE_SUPABASE_URL ?? ''
      ),
      __PULSESCRIBE_SUPABASE_ANON_KEY__: JSON.stringify(
        process.env.PULSESCRIBE_SUPABASE_ANON_KEY ?? ''
      ),
      __PULSESCRIBE_DEEPGRAM_PROXY_URL__: JSON.stringify(
        process.env.PULSESCRIBE_DEEPGRAM_PROXY_URL ?? ''
      ),
      __PULSESCRIBE_AUTH_BASE_URL__: JSON.stringify(
        process.env.PULSESCRIBE_AUTH_BASE_URL ?? ''
      ),
    },
    plugins: [externalizeDepsPlugin({ exclude: ['electron-store'] })],
    build: {
      outDir: 'dist/main',
      lib: {
        entry: 'src/main/main.ts',
      },
      rollupOptions: {
        external: [
          // Node built-ins and native modules that must stay as-is
          'electron',
          '@supabase/supabase-js',
          'ws',
          'path',
          'fs',
          'os',
          'crypto',
          'events',
        ],
      },
    },
    resolve: {
      alias: {
        '@shared': path.resolve(__dirname, 'src/shared'),
      },
    },
  },

  // ── Preload Scripts ─────────────────────────────────────────────────────
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      // V8 bytecode: compiles preload .js → .jsc  (Task 1)
      // Requires sandbox: false at the BrowserWindow level — set in main.ts.
      bytecode: true,
      outDir: 'dist/preload',
      rollupOptions: {
        input: {
          preload: path.resolve(__dirname, 'src/preload/preload.ts'),
          audioHarvestPreload: path.resolve(
            __dirname,
            'src/preload/audioHarvestPreload.ts'
          ),
        },
        external: ['electron', 'electron-store'],
      },
    },
    resolve: {
      alias: {
        '@shared': path.resolve(__dirname, 'src/shared'),
      },
    },
  },

  // ── Renderer (React) ────────────────────────────────────────────────────
  // Renderer runs in a browser context — bytecode is not applicable here.
  // HMR, React fast-refresh, and Tailwind all work exactly as before.
  renderer: {
    root: 'src/renderer',
    plugins: [react()],
    resolve: {
      alias: {
        '@shared': path.resolve(__dirname, 'src/shared'),
        '@': path.resolve(__dirname, 'src/renderer'),
      },
    },
    build: {
      outDir: path.resolve(__dirname, 'dist/renderer'),
      emptyOutDir: true,
      sourcemap: process.env.NODE_ENV !== 'production',
      rollupOptions: {
        input: {
          main: path.resolve(__dirname, 'src/renderer/index.html'),
          audioHarvest: path.resolve(
            __dirname,
            'src/renderer/audio-harvest.html'
          ),
        },
      },
    },
    server: {
      port: 5173,
      strictPort: true,
    },
  },
});
