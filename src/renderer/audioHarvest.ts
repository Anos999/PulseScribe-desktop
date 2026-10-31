/**
 * PulseScribe — Audio Harvest Renderer Script
 *
 * Loaded by audio-harvest.html inside the hidden BrowserWindow. Captures
 * the user's microphone and the system/desktop audio loopback, mixes them
 * down to a single mono channel via the Web Audio API, resamples to 16kHz
 * linear16 PCM (the format Deepgram's nova-2 endpoint expects), and ships
 * fixed-size frames to the main process for relay over the WebSocket.
 */

interface AudioHarvestWindow extends Window {
  audioHarvestAPI: {
    getDesktopAudioSourceId: () => Promise<string | null>;
    sendAudioChunk: (chunk: ArrayBuffer) => void;
  };
}

declare const window: AudioHarvestWindow;

const TARGET_SAMPLE_RATE = 16000;
const FRAME_SIZE = 4096;

let audioContext: AudioContext | null = null;
let micStream: MediaStream | null = null;
let systemStream: MediaStream | null = null;
let scriptProcessor: ScriptProcessorNode | null = null;
let isHarvesting = false;

async function acquireMicStream(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });
}

async function acquireSystemStream(): Promise<MediaStream> {
  const sourceId = await window.audioHarvestAPI.getDesktopAudioSourceId();
  if (!sourceId) {
    throw new Error('No desktop audio source was found for system audio capture.');
  }

  // Electron's chromeMediaSource constraint enables loopback capture of the
  // selected screen's audio output via getUserMedia.
  const constraints = {
    audio: {
      mandatory: {
        chromeMediaSource: 'desktop',
      },
    },
    video: {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: sourceId,
        maxWidth: 1,
        maxHeight: 1,
        maxFrameRate: 1,
      },
    },
  } as unknown as MediaStreamConstraints;

  const stream = await navigator.mediaDevices.getUserMedia(constraints);

  // Drop the dummy video track immediately; we only need the audio track.
  stream.getVideoTracks().forEach((track) => track.stop());

  return stream;
}

function downsampleBuffer(buffer: Float32Array, inputSampleRate: number): Int16Array {
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    return floatTo16BitPCM(buffer);
  }

  const sampleRateRatio = inputSampleRate / TARGET_SAMPLE_RATE;
  const newLength = Math.round(buffer.length / sampleRateRatio);
  const result = new Float32Array(newLength);

  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * sampleRateRatio);
    let accumulator = 0;
    let count = 0;

    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i += 1) {
      accumulator += buffer[i];
      count += 1;
    }

    result[offsetResult] = count > 0 ? accumulator / count : 0;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }

  return floatTo16BitPCM(result);
}

function floatTo16BitPCM(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, input[i]));
    output[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return output;
}

export async function startAudioHarvest(): Promise<{ success: boolean; errorMessage: string | null }> {
  if (isHarvesting) {
    return { success: true, errorMessage: null };
  }

  try {
    audioContext = new AudioContext();

    micStream = await acquireMicStream();

    let combinedStream: MediaStream = micStream;

    try {
      systemStream = await acquireSystemStream();
      combinedStream = new MediaStream([
        ...micStream.getAudioTracks(),
        ...systemStream.getAudioTracks(),
      ]);
    } catch (systemAudioError) {
      console.warn(
        '[audioHarvest] System audio capture unavailable, falling back to mic-only:',
        systemAudioError
      );
    }

    const sourceNode = audioContext.createMediaStreamSource(combinedStream);
    const gainNode = audioContext.createGain();
    gainNode.gain.value = 1.0;

    scriptProcessor = audioContext.createScriptProcessor(FRAME_SIZE, 1, 1);

    sourceNode.connect(gainNode);
    gainNode.connect(scriptProcessor);
    scriptProcessor.connect(audioContext.destination);

    scriptProcessor.onaudioprocess = (event: AudioProcessingEvent) => {
      const inputBuffer = event.inputBuffer.getChannelData(0);
      const pcmFrame = downsampleBuffer(inputBuffer, audioContext!.sampleRate);
      const pcmFrameBuffer = new ArrayBuffer(pcmFrame.byteLength);
      new Int16Array(pcmFrameBuffer).set(pcmFrame);
      window.audioHarvestAPI.sendAudioChunk(pcmFrameBuffer);
    };

    isHarvesting = true;
    return { success: true, errorMessage: null };
  } catch (error) {
    stopAudioHarvest();
    return {
      success: false,
      errorMessage: error instanceof Error ? error.message : 'Failed to start audio capture.',
    };
  }
}

export function stopAudioHarvest(): void {
  if (scriptProcessor) {
    scriptProcessor.disconnect();
    scriptProcessor.onaudioprocess = null;
    scriptProcessor = null;
  }
  if (micStream) {
    micStream.getTracks().forEach((track) => track.stop());
    micStream = null;
  }
  if (systemStream) {
    systemStream.getTracks().forEach((track) => track.stop());
    systemStream = null;
  }
  if (audioContext && audioContext.state !== 'closed') {
    void audioContext.close();
  }
  audioContext = null;
  isHarvesting = false;
}

// Auto-start as soon as this script loads inside the hidden window — the
// main process controls the window's lifecycle (created on startCapture,
// destroyed on stopCapture), so harvesting begins immediately on load.
void startAudioHarvest();

window.addEventListener('beforeunload', () => {
  stopAudioHarvest();
});
