import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendAgentLog,
  deriveAudioAgentSteps,
  deriveSceneExtractorAgentSteps,
  deriveScraperAgentSteps,
  deriveScraperQueueItems,
  deriveTranscriptAgentSteps,
  formatElapsedMs,
  summarizeAgentSteps,
} from './agentRuntime.ts';
import type { ScraperJobEvent } from '../types/extraction.ts';

test('formatElapsedMs formats minutes, seconds, and tenths cleanly', () => {
  assert.equal(formatElapsedMs(0), '00:00.0');
  assert.equal(formatElapsedMs(4350), '00:04.3');
  assert.equal(formatElapsedMs(65200), '01:05.2');
});

test('appendAgentLog deduplicates consecutive identical messages and bounds list length', () => {
  let logs = appendAgentLog([], 'Fetching page', 'info', 200, 3);
  logs = appendAgentLog(logs, 'Fetching page', 'info', 400, 3);
  assert.equal(logs.length, 1);

  logs = appendAgentLog(logs, 'Parsed 10 assets', 'done', 900, 3);
  logs = appendAgentLog(logs, 'Probing sizes', 'info', 1200, 3);
  logs = appendAgentLog(logs, 'Completed batch', 'done', 1900, 3);
  assert.equal(logs.length, 3);
  assert.equal(logs[0].message, 'Parsed 10 assets');
  assert.equal(logs[2].ts, '00:01.9');
});

test('appendAgentLog never produces duplicate ids after hitting maxEntries at identical timestamps', () => {
  let logs: ReturnType<typeof appendAgentLog> = [];
  for (let i = 1; i <= 65; i++) {
    logs = appendAgentLog(logs, `Event ${i}`, 'info', 12588, 40);
  }
  assert.equal(logs.length, 40);
  const ids = logs.map((entry) => entry.id);
  assert.equal(new Set(ids).size, 40);
});

test('deriveScraperAgentSteps clearly separates done, active, and remaining stages', () => {
  const event: ScraperJobEvent = {
    jobId: 'job-1',
    stage: 'probing',
    progress: 78,
    message: 'Inspecting dimensions…',
    targetUrl: 'https://example.com',
    targetUrls: ['https://example.com', 'https://example.org'],
    totalPages: 2,
    completedPages: 2,
    probedCount: 4,
    pages: [
      { url: 'https://example.com', status: 'completed', assetCount: 5 },
      { url: 'https://example.org', status: 'scanning', assetCount: 0 },
    ],
    assets: Array.from({ length: 10 }, (_, idx) => ({
      id: `a-${idx}`,
      url: `https://example.com/${idx}.png`,
      thumbnailUrl: `https://example.com/${idx}.png`,
      proxyUrl: `/api/scraper/jobs/job-1/asset/a-${idx}`,
      mediaType: 'image',
      format: 'png',
      filename: `${idx}.png`,
      sourceTag: 'img',
    })),
  };

  const steps = deriveScraperAgentSteps(event);
  assert.equal(steps.length, 4);
  assert.deepEqual(
    steps.map((s) => s.status),
    ['done', 'done', 'done', 'active']
  );
  assert.ok(steps[3].detail?.includes('4 done · 6 remaining'));

  const summary = summarizeAgentSteps(steps);
  assert.equal(summary.doneCount, 3);
  assert.equal(summary.activeCount, 1);
  assert.equal(summary.remainingCount, 0);

  const queueItems = deriveScraperQueueItems(event);
  assert.equal(queueItems.length, 2);
  assert.equal(queueItems[0].status, 'done');
  assert.equal(queueItems[1].status, 'active');
});

test('deriveAudioAgentSteps and deriveTranscriptAgentSteps reflect upload and active progress accurately', () => {
  const uploadingAudio = deriveAudioAgentSteps(null, 45, 3);
  assert.deepEqual(
    uploadingAudio.map((s) => s.status),
    ['active', 'remaining', 'remaining', 'remaining']
  );

  const processingAudio = deriveAudioAgentSteps(
    {
      jobId: 'a1',
      stage: 'processing',
      progress: 50,
      message: 'Transcoding…',
      items: [
        {
          id: '1',
          originalName: 'a.mp4',
          outputFilename: 'a.mp3',
          outputFormat: 'mp3',
          bitrateOption: '192k',
          status: 'ready',
          progress: 100,
          streamCopied: false,
        },
        {
          id: '2',
          originalName: 'b.mp4',
          outputFilename: 'b.mp3',
          outputFormat: 'mp3',
          bitrateOption: '192k',
          status: 'extracting',
          progress: 40,
          streamCopied: false,
        },
      ],
    },
    null,
    2
  );
  assert.deepEqual(
    processingAudio.map((s) => s.status),
    ['done', 'done', 'active', 'remaining']
  );
  assert.ok(processingAudio[2].detail?.includes('1 done · 1 remaining'));

  const transcriptSteps = deriveTranscriptAgentSteps(
    {
      jobId: 't1',
      stage: 'completed',
      progress: 100,
      message: 'Done',
      items: [],
    },
    null,
    1
  );
  assert.deepEqual(
    transcriptSteps.map((s) => s.status),
    ['done', 'done', 'done', 'done']
  );

  const sceneSteps = deriveSceneExtractorAgentSteps({
    jobId: 's1',
    stage: 'analyzing',
    progress: 35,
    message: 'Scanning frames…',
    framesAnalyzed: 40,
    totalFramesEstimated: 100,
  });
  assert.deepEqual(
    sceneSteps.map((s) => s.status),
    ['done', 'active', 'remaining', 'remaining']
  );
});
