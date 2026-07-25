import { useState, useEffect, useCallback, useRef } from 'react';
import type { TranscriptSegment } from '@shared/types';

export interface UseTranscriptReturn {
  segments: TranscriptSegment[];
  interimSegment: TranscriptSegment | null;
  fullTranscriptText: string;
  clearTranscript: () => void;
}

/**
 * Transcript accumulator.
 *
 * Deepgram sends two kinds of messages per utterance:
 *  1. `is_final: false` — interim results that update rapidly as speech is
 *     recognized. We render only the most recent interim segment without
 *     committing it to the finalized list.
 *  2. `is_final: true` — the confirmed, committed transcript for that
 *     utterance. We append this to the segments array and clear the interim.
 *
 * This prevents flickering in the transcript feed while still giving the
 * user real-time visual feedback that speech is being captured.
 */
export function useTranscript(): UseTranscriptReturn {
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [interimSegment, setInterimSegment] = useState<TranscriptSegment | null>(null);
  // Keep a ref of all final segments for building the full text without
  // triggering extra re-renders on every interim update.
  const finalSegmentsRef = useRef<TranscriptSegment[]>([]);

  useEffect(() => {
    const removeListener = window.pulseAPI.onTranscriptChunk((segment: TranscriptSegment) => {
      if (segment.isFinal) {
        setInterimSegment(null);
        setSegments((prev) => {
          // Deduplicate: if we already have a segment with this id (e.g. from
          // a reconnect re-send), skip it.
          if (prev.some((s) => s.id === segment.id)) return prev;
          const updated = [...prev, segment];
          finalSegmentsRef.current = updated;
          return updated;
        });
      } else {
        // Replace the current interim with the newest partial result
        setInterimSegment(segment);
      }
    });

    return () => {
      removeListener();
    };
  }, []);

  const clearTranscript = useCallback(() => {
    setSegments([]);
    setInterimSegment(null);
    finalSegmentsRef.current = [];
  }, []);

  // Build the plain text used as context for AI prompts. We concatenate all
  // final segments only (not interim), grouped by speaker, with timestamps.
  const fullTranscriptText = finalSegmentsRef.current
    .map((seg) => {
      const minutes = Math.floor(seg.timestampMs / 60000);
      const seconds = Math.floor((seg.timestampMs % 60000) / 1000);
      const timestamp = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
      return `[${timestamp}] ${seg.speaker}: ${seg.text}`;
    })
    .join('\n');

  return { segments, interimSegment, fullTranscriptText, clearTranscript };
}
