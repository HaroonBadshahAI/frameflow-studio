import { useCallback, useEffect, useRef, useState } from 'react';

interface UseTabCaptureOptions {
  onCaptureComplete: (file: File) => void;
}

export interface TabCaptureState {
  isSupported: boolean;
  isRecording: boolean;
  elapsedSec: number;
  captureResolution: { width: number; height: number } | null;
  captureSurface: string | null;
  captureError: string | null;
  startCapture: () => Promise<void>;
  stopCapture: () => void;
  cancelCapture: () => void;
  clearCaptureError: () => void;
}

function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=h264',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return undefined;
}

function formatSurfaceLabel(surface: unknown): string | null {
  if (surface === 'monitor') return 'Full Screen';
  if (surface === 'window') return 'Window';
  if (surface === 'browser') return 'Browser Tab';
  return typeof surface === 'string' && surface.length > 0 ? surface : null;
}

export function useTabCapture({
  onCaptureComplete,
}: UseTabCaptureOptions): TabCaptureState {
  const isSupported =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function' &&
    typeof MediaRecorder !== 'undefined';

  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [captureResolution, setCaptureResolution] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [captureSurface, setCaptureSurface] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const onCompleteRef = useRef(onCaptureComplete);
  onCompleteRef.current = onCaptureComplete;

  const cleanupResources = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      streamRef.current = null;
    }
    recorderRef.current = null;
    chunksRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      cleanupResources();
    };
  }, [cleanupResources]);

  const stopCapture = useCallback(() => {
    cancelledRef.current = false;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      cleanupResources();
      setIsRecording(false);
      setCaptureResolution(null);
      setCaptureSurface(null);
    }
  }, [cleanupResources]);

  const cancelCapture = useCallback(() => {
    cancelledRef.current = true;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      cleanupResources();
      setIsRecording(false);
      setElapsedSec(0);
      setCaptureResolution(null);
      setCaptureSurface(null);
    }
  }, [cleanupResources]);

  const clearCaptureError = useCallback(() => {
    setCaptureError(null);
  }, []);

  const startCapture = useCallback(async () => {
    if (!isSupported) return;
    setCaptureError(null);
    cancelledRef.current = false;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920, max: 3840 },
          height: { ideal: 1080, max: 2160 },
          frameRate: { ideal: 15, max: 30 },
        },
        audio: false,
      });
    } catch (err) {
      if (err instanceof DOMException) {
        if (err.name === 'AbortError') {
          return;
        }
        if (err.name === 'NotAllowedError') {
          setCaptureError(
            'Screen capture permission was denied or blocked inside the embedded preview. Open the app in its own browser tab or upload a video file.'
          );
          return;
        }
      }
      setCaptureError('Could not start screen capture on this browser.');
      return;
    }

    const mimeType = pickRecorderMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, {
            mimeType,
            videoBitsPerSecond: 8_000_000,
          })
        : new MediaRecorder(stream);
    } catch {
      for (const track of stream.getTracks()) track.stop();
      setCaptureError('Browser media recorder failed to initialize.');
      return;
    }

    streamRef.current = stream;
    recorderRef.current = recorder;
    chunksRef.current = [];
    setElapsedSec(0);

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      const settings = videoTrack.getSettings() as MediaTrackSettings & {
        displaySurface?: string;
      };
      if (settings.width && settings.height) {
        setCaptureResolution({ width: settings.width, height: settings.height });
      }
      setCaptureSurface(formatSurfaceLabel(settings.displaySurface));
    }

    setIsRecording(true);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = () => {
      const wasCancelled = cancelledRef.current;
      const recordedChunks = [...chunksRef.current];
      const finalType = recorder.mimeType || mimeType || 'video/webm';

      cleanupResources();
      setIsRecording(false);
      setElapsedSec(0);
      setCaptureResolution(null);
      setCaptureSurface(null);

      if (wasCancelled || recordedChunks.length === 0) {
        return;
      }

      const ext = finalType.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(recordedChunks, { type: finalType });
      const file = new File([blob], `screen_capture_${Date.now()}.${ext}`, {
        type: finalType,
      });
      onCompleteRef.current(file);
    };

    if (videoTrack) {
      videoTrack.addEventListener('ended', () => {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      });
    }

    timerRef.current = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);

    recorder.start(1000);
  }, [cleanupResources, isSupported]);

  return {
    isSupported,
    isRecording,
    elapsedSec,
    captureResolution,
    captureSurface,
    captureError,
    startCapture,
    stopCapture,
    cancelCapture,
    clearCaptureError,
  };
}
