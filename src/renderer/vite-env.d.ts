/// <reference types="vite/client" />

import type { PulseAPI } from '../preload/preload';

interface ImportMetaEnv {
  readonly VITE_SUPABASE_FUNCTIONS_URL: string;
  readonly VITE_PULSESCRIBE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare global {
  interface Window {
    pulseAPI: PulseAPI;
  }
}

export {};
