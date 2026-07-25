/**
 * PulseScribe — Preload Script (Hidden Audio Harvest Window)
 *
 * This hidden frame exists solely to host a renderer-context script that
 * calls navigator.mediaDevices.getUserMedia (mic) and the chromeMediaSource
 * 'desktop' constraint (system audio), mixes them with the Web Audio API,
 * and forwards 16kHz mono PCM frames to the main process for relay to
 * Deepgram. It exposes a minimal bridge distinct from the main window's
 * pulseAPI to keep the attack surface of each context as small as possible.
 */

import { contextBridge, ipcRenderer, desktopCapturer } from 'electron';

const audioHarvestAPI = {
  getDesktopAudioSourceId: async (): Promise<string | null> => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      const primarySource = sources.find((source) => source.id.startsWith('screen:0')) ?? sources[0];
      return primarySource ? primarySource.id : null;
    } catch (error) {
      console.error('[audioHarvestPreload] Failed to enumerate desktop sources:', error);
      return null;
    }
  },

  sendAudioChunk: (chunk: ArrayBuffer): void => {
    ipcRenderer.send('capture:audio-chunk', chunk);
  },
};

export type AudioHarvestAPI = typeof audioHarvestAPI;

contextBridge.exposeInMainWorld('audioHarvestAPI', audioHarvestAPI);
