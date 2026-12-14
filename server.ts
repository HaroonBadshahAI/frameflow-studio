import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  appendUploadChunk,
  completeChunkedUpload,
  createChunkedUploadSession,
  deleteExtractedScene,
  deleteGeneratedClip,
  deleteJob,
  getJob,
  isValidSceneFilename,
  resolveClipFilePath,
  resolveMotionPosterPath,
  resolveMotionVideoPath,
  resolveSceneFilePath,
  startUploadedVideoExtractionJob,
  startYouTubeExtractionJob,
  streamClipsZip,
  streamScenesPdf,
  streamScenesZip,
  sweepStaleTempDirectories,
  takeChunkedUploadFile,
  triggerMotionVideoRegeneration,
  triggerVideoClippingJob,
} from './src/server/extractor.ts';
import {
  cropAndTrimVideoFile,
  extractEmbeddedSubtitles,
  getAsyncCropJob,
  startAsyncCropJob,
} from './src/server/videoCropper.ts';
import {
  cancelAudioBatchJob,
  deleteAudioBatchJob,
  deleteAudioItem,
  getAudioBatchJob,
  resolveAudioItemFilePath,
  startAudioExtractionBatch,
  streamAudioBatchZip,
  type AudioSourceInput,
} from './src/server/audioExtractor.ts';
import {
  cancelTranscriptBatchJob,
  deleteTranscriptBatchJob,
  deleteTranscriptItem,
  getTranscriptBatchJob,
  startTranscriptBatchJob,
  streamTranscriptZipArchive,
  type TranscriptExtractionMode,
  type TranscriptSourceInput,
} from './src/server/transcriptExtractor.ts';
import {
  cancelScraperJob,
  deleteScrapedAssets,
  deleteScraperJob,
  getScraperJob,
  startScraperJob,
  streamScrapedAssetProxy,
  streamScrapedAssetsZip,
} from './src/server/mediaScraper.ts';
import { ALLOWED_AUDIO_SOURCE_EXTENSIONS, normalizeAudioBitrate, normalizeAudioFormat } from './src/lib/audioFormats.ts';
import type {
  CameraMotionPreset,
  CaptionStylePreset,
  CaptureFrameStyle,
  ExtractionOptions,
  MotionGlobalSettings,
  MotionScenePlan,
  TranscriptCueItem,
  TranscriptExportFormat,
  TransitionPreset,
  VideoClipRange,
} from './src/types/extraction.ts';

const PORT = 3000;
const UPLOAD_TEMP_DIR = path.join(os.tmpdir(), 'scene-extractor-uploads');
fs.mkdirSync(UPLOAD_TEMP_DIR, { recursive: true });

const ALLOWED_VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.m4v',
  '.avi',
  '.3gp',
  '.mpeg',
  '.mpg',
]);

const upload = multer({
  dest: UPLOAD_TEMP_DIR,
  limits: {
    fileSize: 500 * 1024 * 1024, // 500 MB
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const isVideoMime =
      file.mimetype.startsWith('video/') ||
      file.mimetype === 'application/octet-stream' ||
      file.mimetype === '';
    if (isVideoMime || ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Please upload an MP4, MOV, WebM, or MKV video.'));
    }
  },
});

const ALLOWED_TRANSCRIPT_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.m4v',
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.flac',
  '.ogg',
  '.srt',
  '.vtt',
  '.ass',
  '.ssa',
]);

const audioUpload = multer({
  dest: UPLOAD_TEMP_DIR,
  limits: {
    fileSize: 500 * 1024 * 1024,
    files: 20,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const okMime = file.mimetype.startsWith('video/') || file.mimetype === 'application/octet-stream';
    if (okMime || ALLOWED_AUDIO_SOURCE_EXTENSIONS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported video format. Please upload MP4, MOV, MKV, WebM, or AVI files.'));
    }
  },
});

const transcriptUpload = multer({
  dest: UPLOAD_TEMP_DIR,
  limits: {
    fileSize: 500 * 1024 * 1024,
    files: 20,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const okMime =
      file.mimetype.startsWith('video/') ||
      file.mimetype.startsWith('audio/') ||
      file.mimetype.startsWith('text/') ||
      file.mimetype === 'application/octet-stream';
    if (okMime || ALLOWED_TRANSCRIPT_EXTENSIONS.has(ext)) {
      cb(null, true);
    } else {
      cb(
        new Error(
          'Unsupported media or subtitle file. Supported: MP4, MOV, MKV, WebM, AVI, MP3, WAV, M4A, AAC, FLAC, OGG, SRT, VTT, ASS.'
        )
      );
    }
  },
});

function parseOptions(body: Record<string, unknown>): ExtractionOptions {
  const rawCount = Number(body.targetSceneCount);
  const targetSceneCount = Number.isFinite(rawCount)
    ? Math.max(5, Math.min(80, Math.round(rawCount)))
    : 20;

  const parseBool = (val: unknown, fallback: boolean): boolean => {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      if (val.toLowerCase() === 'true') return true;
      if (val.toLowerCase() === 'false') return false;
    }
    return fallback;
  };

  return {
    targetSceneCount,
    skipPresenters: parseBool(body.skipPresenters, true),
    removeDuplicates: parseBool(body.removeDuplicates, true),
    autoGenerateMotionVideo: parseBool(body.autoGenerateMotionVideo, true),
    includeVoiceOver: parseBool(body.includeVoiceOver, true),
  };
}

const VALID_CAMERAS = new Set<CameraMotionPreset>([
  'zoom_focus',
  'pullback_overview',
  'pan_sweep',
  'drift_highlight',
]);

const VALID_TRANSITIONS = new Set<TransitionPreset>([
  'smoothleft',
  'fadeblack',
  'slideright',
  'wipeleft',
  'dissolve',
]);

const VALID_CAPTION_STYLES = new Set<CaptionStylePreset>([
  'lower_third',
  'kinetic_highlight',
  'broadcast_bar',
  'minimal_glass',
]);

const VALID_FRAME_STYLES = new Set<CaptureFrameStyle>([
  'browser_frame',
  'studio_tilt',
  'clean_canvas',
]);

function sanitizeMotionSettings(raw: unknown): MotionGlobalSettings {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawTrans = Number(obj.transitionDurationSec);
  const rawSpeed = Number(obj.playbackSpeed);
  const captionStyle =
    typeof obj.captionStyle === 'string' &&
    VALID_CAPTION_STYLES.has(obj.captionStyle as CaptionStylePreset)
      ? (obj.captionStyle as CaptionStylePreset)
      : 'lower_third';
  const frameStyle =
    typeof obj.frameStyle === 'string' &&
    VALID_FRAME_STYLES.has(obj.frameStyle as CaptureFrameStyle)
      ? (obj.frameStyle as CaptureFrameStyle)
      : 'browser_frame';
  const showCursorFocus =
    typeof obj.showCursorFocus === 'boolean' ? obj.showCursorFocus : true;

  return {
    transitionDurationSec: Number.isFinite(rawTrans)
      ? Math.max(0.2, Math.min(1.5, Number(rawTrans.toFixed(2))))
      : 0.45,
    playbackSpeed: Number.isFinite(rawSpeed)
      ? Math.max(0.5, Math.min(2.5, Number(rawSpeed.toFixed(2))))
      : 1,
    captionStyle,
    frameStyle,
    showCursorFocus,
  };
}

function sanitizeCustomStoryboard(
  rawScenes: unknown,
  existingScenes: MotionScenePlan[]
): MotionScenePlan[] | undefined {
  if (!Array.isArray(rawScenes) || rawScenes.length === 0) return undefined;
  const existingMap = new Map(existingScenes.map((s) => [s.sceneId, s]));
  const cleaned: MotionScenePlan[] = [];

  for (const item of rawScenes.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const filename = typeof raw.filename === 'string' ? raw.filename : '';
    if (!isValidSceneFilename(filename)) continue;
    const base = typeof raw.sceneId === 'string' ? existingMap.get(raw.sceneId) : undefined;

    const cameraMotion =
      typeof raw.cameraMotion === 'string' && VALID_CAMERAS.has(raw.cameraMotion as CameraMotionPreset)
        ? (raw.cameraMotion as CameraMotionPreset)
        : base?.cameraMotion ?? 'zoom_focus';

    const transition =
      typeof raw.transition === 'string' && VALID_TRANSITIONS.has(raw.transition as TransitionPreset)
        ? (raw.transition as TransitionPreset)
        : base?.transition ?? 'smoothleft';

    const rawSceneRate = Number(raw.playbackRate);
    const playbackRate = Number.isFinite(rawSceneRate)
      ? Math.max(0.5, Math.min(2.0, Number(rawSceneRate.toFixed(2))))
      : base?.playbackRate ?? 1;

    const rawSceneTrans = Number(raw.transitionDurationSec);
    const transitionDurationSec = Number.isFinite(rawSceneTrans)
      ? Math.max(0.2, Math.min(1.5, Number(rawSceneTrans.toFixed(2))))
      : base?.transitionDurationSec;

    cleaned.push({
      sceneId: base?.sceneId ?? String(raw.sceneId ?? filename),
      sceneIndex: base?.sceneIndex ?? cleaned.length + 1,
      filename,
      timestampFormatted: base?.timestampFormatted ?? String(raw.timestampFormatted ?? '00:00'),
      stepTitle:
        typeof raw.stepTitle === 'string' && raw.stepTitle.trim()
          ? raw.stepTitle.trim().slice(0, 56)
          : base?.stepTitle ?? 'Interface Step',
      caption:
        typeof raw.caption === 'string' && raw.caption.trim()
          ? raw.caption.trim().slice(0, 96)
          : base?.caption ?? 'Updated technical interface view',
      narrationText:
        typeof raw.narrationText === 'string' && raw.narrationText.trim()
          ? raw.narrationText.trim().slice(0, 240)
          : base?.narrationText ?? 'Next step in the walkthrough.',
      role: base?.role ?? 'workflow_step',
      focusX: base?.focusX ?? 0.5,
      focusY: base?.focusY ?? 0.48,
      focusW: base?.focusW ?? 0.36,
      focusH: base?.focusH ?? 0.34,
      cameraMotion,
      transition,
      durationSec: Math.max(
        1.8,
        Math.min(10.0, Number(raw.durationSec) || base?.durationSec || 4.2)
      ),
      playbackRate,
      transitionDurationSec,
      detectedKeywords: base?.detectedKeywords ?? [],
    });
  }

  return cleaned.length > 0 ? cleaned : undefined;
}

async function startServer(): Promise<void> {
  sweepStaleTempDirectories();
  const sweepTimer = setInterval(sweepStaleTempDirectories, 10 * 60 * 1000);
  sweepTimer.unref();

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/extract/youtube', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const url = typeof body.url === 'string' ? body.url : '';
    const options = parseOptions(body);

    const { job, validationError } = startYouTubeExtractionJob(url, options);
    if (validationError || !job) {
      res.status(400).json({ error: validationError });
      return;
    }

    res.status(202).json({ jobId: job.jobId });
  });

  app.post('/api/extract/upload', (req, res) => {
    upload.single('video')(req, res, (err) => {
      if (err) {
        res.status(400).json({
          error: {
            code: 'UNSUPPORTED_VIDEO',
            message: err instanceof Error ? err.message : 'Video upload failed.',
            canFallbackToUpload: true,
          },
        });
        return;
      }

      if (!req.file) {
        res.status(400).json({
          error: {
            code: 'UNSUPPORTED_VIDEO',
            message: 'Please select a video file to extract scenes from.',
            canFallbackToUpload: true,
          },
        });
        return;
      }

      const options = parseOptions((req.body ?? {}) as Record<string, unknown>);
      try {
        const job = startUploadedVideoExtractionJob(
          req.file.path,
          req.file.originalname,
          options
        );
        res.status(202).json({ jobId: job.jobId });
      } catch (moveErr) {
        try {
          fs.rmSync(req.file.path, { force: true });
        } catch {
          // Ignore cleanup error
        }
        res.status(500).json({
          error: {
            code: 'PROCESSING_FAILED',
            message:
              moveErr instanceof Error ? moveErr.message : 'Failed to prepare uploaded video.',
            canFallbackToUpload: true,
          },
        });
      }
    });
  });

  app.post('/api/extract/upload/init', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const filename = typeof body.filename === 'string' && body.filename.trim()
      ? path.basename(body.filename.trim())
      : 'video.mp4';
    const totalSize = Number(body.totalSize) || 0;

    if (totalSize <= 0 || totalSize > 500 * 1024 * 1024) {
      res.status(400).json({
        error: {
          code: 'UNSUPPORTED_VIDEO',
          message: 'Video file must be between 1 byte and 500 MB.',
          canFallbackToUpload: true,
        },
      });
      return;
    }

    const { uploadId } = createChunkedUploadSession(filename, totalSize);
    res.status(201).json({ uploadId });
  });

  const handleChunkUpload: express.RequestHandler = (req, res) => {
    const chunkIndex = Number(req.query.index);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
      res.status(400).json({ error: 'Invalid chunk index.' });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: 'Empty chunk payload.' });
      return;
    }

    const result = appendUploadChunk(req.params.uploadId, chunkIndex, req.body);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, receivedBytes: result.receivedBytes });
  };

  app.put(
    '/api/extract/upload/:uploadId/chunk',
    express.raw({ type: 'application/octet-stream', limit: '10mb' }),
    handleChunkUpload
  );
  app.post(
    '/api/extract/upload/:uploadId/chunk',
    express.raw({ type: 'application/octet-stream', limit: '10mb' }),
    handleChunkUpload
  );

  app.post('/api/extract/upload/:uploadId/complete', (req, res) => {
    const options = parseOptions((req.body ?? {}) as Record<string, unknown>);
    const { job, error } = completeChunkedUpload(req.params.uploadId, options);
    if (error || !job) {
      res.status(400).json({
        error: {
          code: 'PROCESSING_FAILED',
          message: error ?? 'Could not finalize uploaded video.',
          canFallbackToUpload: true,
        },
      });
      return;
    }
    res.status(202).json({ jobId: job.jobId });
  });

  app.get('/api/jobs/:jobId/progress', (req, res) => {
    const job = getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Extraction job not found or expired.' });
      return;
    }

    if (req.headers.accept?.includes('text/event-stream')) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const sendEvent = (payload: unknown) => {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };

      sendEvent(job.latestEvent);

      if (
        job.latestEvent.stage === 'completed' ||
        job.latestEvent.stage === 'failed'
      ) {
        res.end();
        return;
      }

      const onProgress = (event: unknown) => {
        sendEvent(event);
        const stage = (event as { stage?: string }).stage;
        if (stage === 'completed' || stage === 'failed') {
          cleanupListener();
          res.end();
        }
      };

      const heartbeat = setInterval(() => {
        res.write(': keep-alive\n\n');
      }, 15000);

      const cleanupListener = () => {
        clearInterval(heartbeat);
        job.emitter.off('progress', onProgress);
      };

      job.emitter.on('progress', onProgress);
      req.on('close', cleanupListener);
      return;
    }

    res.json(job.latestEvent);
  });

  app.get('/api/jobs/:jobId/scenes/:filename', (req, res) => {
    const filePath = resolveSceneFilePath(req.params.jobId, req.params.filename);
    if (!filePath) {
      res.status(404).json({ error: 'Scene image not found.' });
      return;
    }

    if (req.query.download === '1') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${req.params.filename}"`
      );
    }
    res.setHeader('Content-Type', 'image/png');
    res.sendFile(filePath);
  });

  app.post('/api/jobs/:jobId/motion/generate', (req, res) => {
    const job = getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Extraction job not found or expired.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const includeVoiceOver =
      typeof body.includeVoiceOver === 'boolean' ? body.includeVoiceOver : true;
    const videoTitle =
      typeof body.videoTitle === 'string' ? body.videoTitle.slice(0, 80) : undefined;
    const existingMotionScenes = job.latestEvent.motionVideo?.scenes ?? [];
    const customScenes = sanitizeCustomStoryboard(body.scenes, existingMotionScenes);
    const settings = sanitizeMotionSettings(body.settings);

    const result = triggerMotionVideoRegeneration(req.params.jobId, {
      includeVoiceOver,
      videoTitle,
      customScenes,
      settings,
    });

    if (!result.started) {
      res.status(400).json({ error: result.error ?? 'Could not start motion video render.' });
      return;
    }
    res.status(202).json({ ok: true, jobId: job.jobId });
  });

  app.get('/api/jobs/:jobId/motion/video', (req, res) => {
    const job = getJob(req.params.jobId);
    const videoPath = resolveMotionVideoPath(req.params.jobId);
    if (!job || !videoPath) {
      res.status(404).json({ error: 'Motion graphics video not found.' });
      return;
    }

    const baseName = (job.latestEvent.metadata?.title || 'motion_tutorial')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'motion_tutorial';

    if (req.query.download === '1') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${baseName}_motion.mp4"`
      );
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.sendFile(videoPath);
  });

  app.get('/api/jobs/:jobId/motion/poster', (req, res) => {
    const posterPath = resolveMotionPosterPath(req.params.jobId);
    if (!posterPath) {
      res.status(404).json({ error: 'Motion video poster not found.' });
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.sendFile(posterPath);
  });

  app.post('/api/jobs/:jobId/clips/generate', async (req, res) => {
    const job = getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Extraction job not found or expired.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const sourceMode = body.sourceMode === 'motion' ? 'motion' : 'original';
    const rawRanges = Array.isArray(body.ranges) ? body.ranges : [];
    const ranges: VideoClipRange[] = [];

    for (const item of rawRanges.slice(0, 16)) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const startSec = Number(r.startSec);
      const endSec = Number(r.endSec);
      if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec + 0.3) {
        continue;
      }
      ranges.push({
        title:
          typeof r.title === 'string' && r.title.trim()
            ? r.title.trim().slice(0, 60)
            : `Clip ${ranges.length + 1}`,
        startSec: Math.max(0, Number(startSec.toFixed(2))),
        endSec: Number(endSec.toFixed(2)),
      });
    }

    if (ranges.length === 0) {
      res.status(400).json({ error: 'Provide at least one valid clip time range (> 0.3s).' });
      return;
    }

    const result = await triggerVideoClippingJob(req.params.jobId, {
      sourceMode,
      ranges,
    });

    if (result.error || !result.clips) {
      res.status(400).json({ error: result.error ?? 'Failed to generate video clips.' });
      return;
    }

    res.json({ clips: result.clips });
  });

  app.get('/api/jobs/:jobId/clips/download/zip', (req, res) => {
    const job = getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Extraction job not found.' });
      return;
    }
    streamClipsZip(job, res);
  });

  app.get('/api/jobs/:jobId/clips/:filename', (req, res) => {
    const filePath = resolveClipFilePath(req.params.jobId, req.params.filename);
    if (!filePath) {
      res.status(404).json({ error: 'Video clip not found.' });
      return;
    }
    if (req.query.download === '1') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${req.params.filename}"`
      );
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.sendFile(filePath);
  });

  app.delete('/api/jobs/:jobId/clips/:filename', (req, res) => {
    const result = deleteGeneratedClip(req.params.jobId, req.params.filename);
    if (!result.deleted || !result.clips) {
      res.status(404).json({ error: result.error ?? 'Video clip not found.' });
      return;
    }
    res.json({ clips: result.clips });
  });

  app.delete('/api/jobs/:jobId/scenes/:filename', (req, res) => {
    const result = deleteExtractedScene(req.params.jobId, req.params.filename);
    if (!result.deleted || !result.scenes) {
      res.status(404).json({ error: result.error ?? 'Scene image not found.' });
      return;
    }
    res.json({
      scenes: result.scenes,
      motionScenes: result.motionScenes,
    });
  });

  app.get('/api/jobs/:jobId/download/zip', (req, res) => {
    const job = getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Extraction job not found.' });
      return;
    }
    const orderParam = typeof req.query.order === 'string' ? req.query.order : '';
    const orderedFilenames = orderParam
      ? orderParam
          .split(',')
          .map((s) => s.trim())
          .filter((s) => isValidSceneFilename(s))
      : undefined;
    streamScenesZip(job, res, orderedFilenames);
  });

  app.get('/api/jobs/:jobId/download/pdf', (req, res) => {
    const job = getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Extraction job not found.' });
      return;
    }
    const orderParam = typeof req.query.order === 'string' ? req.query.order : '';
    const orderedFilenames = orderParam
      ? orderParam
          .split(',')
          .map((s) => s.trim())
          .filter((s) => isValidSceneFilename(s))
      : undefined;
    streamScenesPdf(job, res, orderedFilenames);
  });

  app.delete('/api/jobs/:jobId', (req, res) => {
    const removed = deleteJob(req.params.jobId);
    res.json({ deleted: removed });
  });

  app.post('/api/video/crop', (req, res) => {
    upload.single('video')(req, res, async (err) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No video file was provided for cropping.' });
        return;
      }

      const inputPath = req.file.path;
      const outputPath = `${inputPath}_cropped.mp4`;
      const cleanup = () => {
        try {
          fs.rmSync(inputPath, { force: true });
        } catch {
          // Ignore
        }
        try {
          fs.rmSync(outputPath, { force: true });
        } catch {
          // Ignore
        }
      };

      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const cropRect = {
          x: Number(body.cropX ?? 0),
          y: Number(body.cropY ?? 0),
          width: Number(body.cropW ?? 1),
          height: Number(body.cropH ?? 1),
        };
        const startSec = Number(body.startSec ?? 0);
        const endSec = Number(body.endSec ?? 999999);

        const result = await cropAndTrimVideoFile({
          inputPath,
          outputPath,
          cropRect,
          startSec,
          endSec,
        });

        const baseName = (path.basename(req.file.originalname, path.extname(req.file.originalname)) || 'video')
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 48) || 'video';

        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${baseName}_cropped_${result.width}x${result.height}.mp4"`
        );
        res.setHeader('X-Cropped-Width', String(result.width));
        res.setHeader('X-Cropped-Height', String(result.height));
        res.setHeader('X-Cropped-Duration', String(result.durationSec));
        res.sendFile(outputPath, () => {
          cleanup();
        });
      } catch (cropErr) {
        cleanup();
        res.status(500).json({
          error:
            cropErr instanceof Error
              ? cropErr.message
              : 'Unable to crop video with FFmpeg.',
        });
      }
    });
  });

  app.post('/api/video/crop/chunked/:uploadId', async (req, res) => {
    const taken = takeChunkedUploadFile(req.params.uploadId);
    if (taken.error || !taken.filePath || !taken.jobDir) {
      res.status(400).json({ error: taken.error ?? 'Uploaded video session not found.' });
      return;
    }

    const inputPath = taken.filePath;
    const jobDir = taken.jobDir;
    const outputPath = path.join(jobDir, 'cropped_output.mp4');
    const cleanupDir = () => {
      try {
        fs.rmSync(jobDir, { recursive: true, force: true });
      } catch {
        // Ignore
      }
    };

    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const cropRect = {
        x: Number(body.cropX ?? 0),
        y: Number(body.cropY ?? 0),
        width: Number(body.cropW ?? 1),
        height: Number(body.cropH ?? 1),
      };
      const startSec = Number(body.startSec ?? 0);
      const endSec = Number(body.endSec ?? 999999);

      const result = await cropAndTrimVideoFile({
        inputPath,
        outputPath,
        cropRect,
        startSec,
        endSec,
      });

      const origName = taken.originalName || 'video.mp4';
      const baseName =
        path
          .basename(origName, path.extname(origName))
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 48) || 'video';

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${baseName}_cropped_${result.width}x${result.height}.mp4"`
      );
      res.setHeader('X-Cropped-Width', String(result.width));
      res.setHeader('X-Cropped-Height', String(result.height));
      res.setHeader('X-Cropped-Duration', String(result.durationSec));
      res.sendFile(outputPath, () => {
        cleanupDir();
      });
    } catch (cropErr) {
      cleanupDir();
      res.status(500).json({
        error:
          cropErr instanceof Error
            ? cropErr.message
            : 'Unable to trim or crop video with FFmpeg.',
      });
    }
  });

  app.post('/api/video/crop/jobs/start', (req, res) => {
    upload.single('video')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No video file was provided for trimming/cropping.' });
        return;
      }

      const inputPath = req.file.path;
      const outputPath = `${inputPath}_cropped.mp4`;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const record = startAsyncCropJob({
        inputPath,
        outputPath,
        originalName: req.file.originalname || 'video.mp4',
        cropRect: {
          x: Number(body.cropX ?? 0),
          y: Number(body.cropY ?? 0),
          width: Number(body.cropW ?? 1),
          height: Number(body.cropH ?? 1),
        },
        startSec: Number(body.startSec ?? 0),
        endSec: Number(body.endSec ?? 999999),
        cleanupAll: () => {
          try {
            fs.rmSync(inputPath, { force: true });
          } catch {
            // Ignore
          }
          try {
            fs.rmSync(outputPath, { force: true });
          } catch {
            // Ignore
          }
        },
      });

      res.status(202).json({ cropJobId: record.cropJobId });
    });
  });

  app.post('/api/video/crop/jobs/chunked/:uploadId', (req, res) => {
    const taken = takeChunkedUploadFile(req.params.uploadId);
    if (taken.error || !taken.filePath || !taken.jobDir) {
      res.status(400).json({ error: taken.error ?? 'Uploaded video session not found.' });
      return;
    }

    const inputPath = taken.filePath;
    const jobDir = taken.jobDir;
    const outputPath = path.join(jobDir, 'cropped_output.mp4');
    const body = (req.body ?? {}) as Record<string, unknown>;

    const record = startAsyncCropJob({
      inputPath,
      outputPath,
      originalName: taken.originalName || 'video.mp4',
      cropRect: {
        x: Number(body.cropX ?? 0),
        y: Number(body.cropY ?? 0),
        width: Number(body.cropW ?? 1),
        height: Number(body.cropH ?? 1),
      },
      startSec: Number(body.startSec ?? 0),
      endSec: Number(body.endSec ?? 999999),
      cleanupAll: () => {
        try {
          fs.rmSync(jobDir, { recursive: true, force: true });
        } catch {
          // Ignore
        }
      },
    });

    res.status(202).json({ cropJobId: record.cropJobId });
  });

  app.get('/api/video/crop/jobs/:cropJobId', (req, res) => {
    const job = getAsyncCropJob(req.params.cropJobId);
    if (!job) {
      res.status(404).json({ error: 'Trim/crop export job not found or expired.' });
      return;
    }
    res.json({
      cropJobId: job.cropJobId,
      status: job.status,
      width: job.width,
      height: job.height,
      durationSec: job.durationSec,
      fileSizeBytes: job.fileSizeBytes,
      filename: job.filename,
      error: job.error,
    });
  });

  app.get('/api/video/crop/jobs/:cropJobId/file', (req, res) => {
    const job = getAsyncCropJob(req.params.cropJobId);
    if (!job) {
      res.status(404).json({ error: 'Trim/crop export job not found or expired.' });
      return;
    }
    if (job.status === 'failed') {
      res.status(500).json({ error: job.error || 'Trim/crop export failed.' });
      return;
    }
    if (job.status !== 'ready' || !fs.existsSync(job.outputPath)) {
      res.status(409).json({ error: 'Trim/crop export is not ready yet.' });
      return;
    }

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${job.filename}"`
    );
    if (job.width) res.setHeader('X-Cropped-Width', String(job.width));
    if (job.height) res.setHeader('X-Cropped-Height', String(job.height));
    if (job.durationSec) res.setHeader('X-Cropped-Duration', String(job.durationSec));
    res.sendFile(job.outputPath);
  });

  app.post('/api/video/subtitles', (req, res) => {
    upload.single('video')(req, res, async (err) => {
      if (err) {
        res.status(400).json({ tracks: [], error: err instanceof Error ? err.message : 'Upload failed.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ tracks: [], error: 'No video file provided.' });
        return;
      }
      const inputPath = req.file.path;
      try {
        const tracks = await extractEmbeddedSubtitles(inputPath);
        res.json({ tracks });
      } finally {
        try {
          fs.rmSync(inputPath, { force: true });
        } catch {
          // Ignore
        }
      }
    });
  });

  // --- Video-to-Audio Extraction Routes ---
  app.post('/api/audio/jobs/start', (req, res) => {
    audioUpload.array('files', 20)(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Video upload failed.' });
        return;
      }
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Please select at least one video file to extract audio from.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const outputFormat = normalizeAudioFormat(body.format);
      const bitrateOption = normalizeAudioBitrate(body.bitrate);

      const inputs: AudioSourceInput[] = files.map((file) => ({
        inputPath: file.path,
        originalName: file.originalname || 'video.mp4',
      }));

      const job = startAudioExtractionBatch({ inputs, outputFormat, bitrateOption });
      res.status(202).json({ jobId: job.jobId });
    });
  });

  app.post('/api/audio/jobs/chunked', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawIds = Array.isArray(body.uploadIds) ? body.uploadIds : [];
    const inputs: AudioSourceInput[] = [];

    for (const id of rawIds.slice(0, 20)) {
      if (typeof id !== 'string') continue;
      const taken = takeChunkedUploadFile(id);
      if (!taken.error && taken.filePath) {
        inputs.push({
          inputPath: taken.filePath,
          originalName: taken.originalName || 'video.mp4',
          cleanupDir: taken.jobDir,
        });
      }
    }

    if (inputs.length === 0) {
      res.status(400).json({ error: 'No valid uploaded video files were found.' });
      return;
    }

    const job = startAudioExtractionBatch({
      inputs,
      outputFormat: normalizeAudioFormat(body.format),
      bitrateOption: normalizeAudioBitrate(body.bitrate),
    });
    res.status(202).json({ jobId: job.jobId });
  });

  app.get('/api/audio/jobs/:jobId', (req, res) => {
    const job = getAudioBatchJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Audio extraction job not found or expired.' });
      return;
    }
    res.json(job.latestEvent);
  });

  app.get('/api/audio/jobs/:jobId/file/:itemId', (req, res) => {
    const resolved = resolveAudioItemFilePath(req.params.jobId, req.params.itemId);
    if (!resolved) {
      res.status(404).json({ error: 'Extracted audio file not found.' });
      return;
    }
    res.setHeader('Content-Type', resolved.mimeType);
    if (req.query.download === '1') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${resolved.item.outputFilename}"`
      );
    }
    res.sendFile(resolved.filePath);
  });

  app.get('/api/audio/jobs/:jobId/zip', (req, res) => {
    streamAudioBatchZip(req.params.jobId, res);
  });

  app.post('/api/audio/jobs/:jobId/cancel', (req, res) => {
    const cancelled = cancelAudioBatchJob(req.params.jobId);
    if (!cancelled) {
      res.status(404).json({ error: 'Audio extraction job not found.' });
      return;
    }
    res.json({ cancelled: true });
  });

  app.delete('/api/audio/jobs/:jobId/items/:itemId', (req, res) => {
    const result = deleteAudioItem(req.params.jobId, req.params.itemId);
    if (!result.deleted || !result.event) {
      res.status(404).json({ error: result.error ?? 'Extracted audio file not found.' });
      return;
    }
    res.json(result.event);
  });

  app.delete('/api/audio/jobs/:jobId', (req, res) => {
    res.json({ deleted: deleteAudioBatchJob(req.params.jobId) });
  });

  // --- Subtitle & Transcript Extraction Routes ---
  app.post('/api/transcript/jobs/start', (req, res) => {
    transcriptUpload.array('files', 20)(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'File upload failed.' });
        return;
      }
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Please upload at least one video, audio, or subtitle file.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const language = typeof body.language === 'string' ? body.language : 'auto';
      const rawMode = body.mode;
      const mode: TranscriptExtractionMode =
        rawMode === 'whisper_only' || rawMode === 'embedded_only' ? rawMode : 'auto';

      const inputs: TranscriptSourceInput[] = files.map((file) => ({
        inputPath: file.path,
        originalName: file.originalname || 'media.mp4',
      }));

      const job = startTranscriptBatchJob({ inputs, language, mode });
      res.status(202).json({ jobId: job.jobId });
    });
  });

  app.post('/api/transcript/jobs/chunked', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawIds = Array.isArray(body.uploadIds) ? body.uploadIds : [];
    const inputs: TranscriptSourceInput[] = [];

    for (const id of rawIds.slice(0, 20)) {
      if (typeof id !== 'string') continue;
      const taken = takeChunkedUploadFile(id);
      if (!taken.error && taken.filePath) {
        inputs.push({
          inputPath: taken.filePath,
          originalName: taken.originalName || 'media.mp4',
          cleanupDir: taken.jobDir,
        });
      }
    }

    if (inputs.length === 0) {
      res.status(400).json({ error: 'No valid uploaded files were found.' });
      return;
    }

    const language = typeof body.language === 'string' ? body.language : 'auto';
    const rawMode = body.mode;
    const mode: TranscriptExtractionMode =
      rawMode === 'whisper_only' || rawMode === 'embedded_only' ? rawMode : 'auto';

    const job = startTranscriptBatchJob({ inputs, language, mode });
    res.status(202).json({ jobId: job.jobId });
  });

  app.get('/api/transcript/jobs/:jobId', (req, res) => {
    const job = getTranscriptBatchJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Transcript extraction job not found or expired.' });
      return;
    }
    res.json(job.latestEvent);
  });

  app.post('/api/transcript/jobs/:jobId/cancel', (req, res) => {
    const cancelled = cancelTranscriptBatchJob(req.params.jobId);
    if (!cancelled) {
      res.status(404).json({ error: 'Transcript extraction job not found.' });
      return;
    }
    res.json({ cancelled: true });
  });

  app.delete('/api/transcript/jobs/:jobId/items/:itemId', (req, res) => {
    const result = deleteTranscriptItem(req.params.jobId, req.params.itemId);
    if (!result.deleted || !result.event) {
      res.status(404).json({ error: result.error ?? 'Transcript file item not found.' });
      return;
    }
    res.json(result.event);
  });

  app.delete('/api/transcript/jobs/:jobId', (req, res) => {
    res.json({ deleted: deleteTranscriptBatchJob(req.params.jobId) });
  });

  const VALID_EXPORT_FORMATS = new Set<TranscriptExportFormat>([
    'txt',
    'md',
    'srt',
    'vtt',
    'ass',
    'csv',
    'json',
  ]);

  app.post(
    '/api/transcript/export-zip',
    express.json({ limit: '5mb' }),
    (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawFormat = typeof body.format === 'string' ? body.format.toLowerCase() : 'srt';
      const format: TranscriptExportFormat = VALID_EXPORT_FORMATS.has(
        rawFormat as TranscriptExportFormat
      )
        ? (rawFormat as TranscriptExportFormat)
        : 'srt';
      const subtitleOnly = Boolean(body.subtitleOnly);
      const rawEntries = Array.isArray(body.entries) ? body.entries : [];

      const entries: Array<{
        title: string;
        language?: string;
        source?: string;
        durationSec?: number;
        cues: TranscriptCueItem[];
      }> = [];

      for (const item of rawEntries.slice(0, 30)) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const rawCues = Array.isArray(obj.cues) ? obj.cues : [];
        const cues: TranscriptCueItem[] = rawCues
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .map((c, idx) => ({
            id: typeof c.id === 'string' ? c.id : `cue-${idx + 1}`,
            startSec: Math.max(0, Number(c.startSec) || 0),
            endSec: Math.max((Number(c.startSec) || 0) + 0.1, Number(c.endSec) || 1),
            text: typeof c.text === 'string' ? c.text : '',
          }))
          .filter((c) => c.text.trim().length > 0);

        if (cues.length > 0) {
          entries.push({
            title: typeof obj.title === 'string' && obj.title.trim() ? obj.title : `transcript_${entries.length + 1}`,
            language: typeof obj.language === 'string' ? obj.language : undefined,
            source: typeof obj.source === 'string' ? obj.source : undefined,
            durationSec: Number.isFinite(Number(obj.durationSec)) ? Number(obj.durationSec) : undefined,
            cues,
          });
        }
      }

      if (entries.length === 0) {
        res.status(400).json({ error: 'Provide at least one non-empty transcript track to export.' });
        return;
      }

      streamTranscriptZipArchive({ entries, format, subtitleOnly, res });
    }
  );

  // --- Website Media Scraper Routes ---
  app.post('/api/scraper/jobs/start', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawUrls = Array.isArray(body.urls)
      ? body.urls.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
      : undefined;
    const rawText =
      typeof body.rawUrlsText === 'string'
        ? body.rawUrlsText
        : typeof body.url === 'string'
        ? body.url
        : '';

    const options = {
      crawlSubPages: Boolean(body.crawlSubPages),
      maxPages:
        typeof body.maxPages === 'number' && Number.isFinite(body.maxPages)
          ? body.maxPages
          : undefined,
      includeImages: body.includeImages !== false,
      includeVideos: body.includeVideos !== false,
      deduplicateAcrossPages: body.deduplicateAcrossPages !== false,
    };

    const result = startScraperJob(
      rawUrls && rawUrls.length > 0 ? rawUrls : rawText,
      options
    );
    if (result.error || !result.job) {
      res.status(400).json({ error: result.error ?? 'Enter a valid public webpage URL.' });
      return;
    }
    res.status(202).json({ jobId: result.job.jobId });
  });

  app.get('/api/scraper/jobs/:jobId', (req, res) => {
    const job = getScraperJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Scraper session not found or expired.' });
      return;
    }
    res.json(job.latestEvent);
  });

  app.get('/api/scraper/jobs/:jobId/asset/:assetId', (req, res) => {
    const download = req.query.download === '1';
    void streamScrapedAssetProxy(req.params.jobId, req.params.assetId, download, res);
  });

  app.post('/api/scraper/jobs/:jobId/zip', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const assetIds = Array.isArray(body.assetIds)
      ? body.assetIds.filter((id): id is string => typeof id === 'string')
      : undefined;
    void streamScrapedAssetsZip(req.params.jobId, assetIds, res);
  });

  app.post('/api/scraper/jobs/:jobId/cancel', (req, res) => {
    const cancelled = cancelScraperJob(req.params.jobId);
    if (!cancelled) {
      res.status(404).json({ error: 'Scraper session not found.' });
      return;
    }
    res.json({ cancelled: true });
  });

  app.delete('/api/scraper/jobs/:jobId/assets/:assetId', (req, res) => {
    const result = deleteScrapedAssets(req.params.jobId, [req.params.assetId]);
    if (result.deletedCount === 0 || !result.assets) {
      res.status(404).json({ error: result.error ?? 'Scraped media asset not found.' });
      return;
    }
    res.json({
      deletedCount: result.deletedCount,
      assets: result.assets,
      message: result.message,
    });
  });

  app.post('/api/scraper/jobs/:jobId/assets/delete', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const assetIds = Array.isArray(body.assetIds)
      ? body.assetIds.filter((id): id is string => typeof id === 'string')
      : [];
    if (assetIds.length === 0) {
      res.status(400).json({ error: 'Provide at least one asset ID to remove.' });
      return;
    }
    const result = deleteScrapedAssets(req.params.jobId, assetIds);
    if (result.deletedCount === 0 || !result.assets) {
      res.status(404).json({ error: result.error ?? 'Scraped media assets not found.' });
      return;
    }
    res.json({
      deletedCount: result.deletedCount,
      assets: result.assets,
      message: result.message,
    });
  });

  app.delete('/api/scraper/jobs/:jobId', (req, res) => {
    res.json({ deleted: deleteScraperJob(req.params.jobId) });
  });

  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : {},
        ws: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      const noopViteClient = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`;
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(noopViteClient);
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Scene Extractor server listening on http://localhost:${PORT}`);
  });
}

void startServer();
