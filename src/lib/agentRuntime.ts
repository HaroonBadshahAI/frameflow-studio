import type {
  AgentLogEntry,
  AgentQueueItem,
  AgentStepItem,
  AudioBatchJobEvent,
  JobProgressEvent,
  ScraperJobEvent,
  TranscriptBatchJobEvent,
} from '../types/extraction.ts';

export function formatElapsedMs(ms: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSec = safeMs / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor((safeMs % 1000) / 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

let nextAgentLogSequence = 0;

export function appendAgentLog(
  existing: AgentLogEntry[] | undefined,
  message: string,
  level: AgentLogEntry['level'] = 'info',
  elapsedMs = 0,
  maxEntries = 40
): AgentLogEntry[] {
  const cleaned = message.trim();
  if (!cleaned) return existing ?? [];
  const list = existing ? [...existing] : [];
  const last = list[list.length - 1];
  if (last && last.message === cleaned && last.level === level) {
    return list;
  }
  const usedIds = new Set(list.map((entry) => entry.id));
  const roundedMs = Math.round(elapsedMs);
  let id = '';
  do {
    nextAgentLogSequence += 1;
    id = `log-${nextAgentLogSequence}-${roundedMs}`;
  } while (usedIds.has(id));

  list.push({
    id,
    ts: formatElapsedMs(elapsedMs),
    level,
    message: cleaned,
  });
  if (list.length > maxEntries) {
    return list.slice(list.length - maxEntries);
  }
  return list;
}

export function summarizeAgentSteps(steps: AgentStepItem[]): {
  doneCount: number;
  activeCount: number;
  remainingCount: number;
  failedCount: number;
  activeLabel?: string;
} {
  let doneCount = 0;
  let activeCount = 0;
  let remainingCount = 0;
  let failedCount = 0;
  let activeLabel: string | undefined;

  for (const s of steps) {
    if (s.status === 'done') doneCount++;
    else if (s.status === 'active') {
      activeCount++;
      if (!activeLabel) activeLabel = s.label;
    } else if (s.status === 'failed') {
      failedCount++;
    } else {
      remainingCount++;
    }
  }

  return { doneCount, activeCount, remainingCount, failedCount, activeLabel };
}

export function deriveScraperAgentSteps(event: ScraperJobEvent | null): AgentStepItem[] {
  const totalPages = event?.totalPages ?? 1;
  const donePages = event?.completedPages ?? 0;
  const remPages = Math.max(0, totalPages - donePages);
  const totalAssets = event?.assets.length ?? 0;
  const probedCount = event?.probedCount ?? 0;
  const remProbe = Math.max(0, totalAssets - probedCount);
  const stage = event?.stage ?? 'queued';

  const stageRank = (() => {
    switch (stage) {
      case 'queued':
      case 'validating':
        return 0;
      case 'fetching':
        return 1;
      case 'parsing':
        return 2;
      case 'probing':
        return 3;
      case 'completed':
        return 4;
      default:
        return 0;
    }
  })();

  const statusFor = (idx: number): AgentStepItem['status'] => {
    if (stage === 'failed' && idx === stageRank) return 'failed';
    if (stage === 'completed' || idx < stageRank) return 'done';
    if (idx === stageRank) return 'active';
    return 'remaining';
  };

  return [
    {
      id: 'validate',
      label: 'Validate URLs, DNS & robots.txt',
      detail:
        stageRank > 0
          ? `${totalPages} link${totalPages === 1 ? '' : 's'} checked`
          : 'Checking safety rules',
      status: statusFor(0),
    },
    {
      id: 'fetch',
      label: 'Fetch & Crawl Webpages',
      detail:
        stageRank > 1
          ? `${donePages}/${totalPages} pages done`
          : `${donePages} done · ${remPages} remaining`,
      status: statusFor(1),
    },
    {
      id: 'parse',
      label: 'Extract Media Tags & Deduplicate',
      detail:
        totalAssets > 0
          ? `${totalAssets} unique assets found`
          : stageRank === 2
            ? 'Scanning HTML & CSS'
            : 'Pending HTML parse',
      status: statusFor(2),
    },
    {
      id: 'probe',
      label: 'Probe Dimensions & File Sizes',
      detail:
        stage === 'completed'
          ? `${totalAssets} inspected`
          : totalAssets > 0
            ? `${probedCount} done · ${remProbe} remaining`
            : 'Waiting for media list',
      status: statusFor(3),
    },
  ];
}

export function deriveScraperQueueItems(event: ScraperJobEvent | null): AgentQueueItem[] {
  if (!event || !event.pages || event.pages.length === 0) return [];
  return event.pages.map((p, idx) => {
    let label = p.url;
    try {
      const u = new URL(p.finalUrl || p.url);
      label = `${u.hostname}${u.pathname === '/' ? '' : u.pathname}`;
    } catch {
      label = p.url;
    }
    const status: AgentQueueItem['status'] =
      p.status === 'completed'
        ? 'done'
        : p.status === 'scanning'
          ? 'active'
          : p.status === 'failed' || p.status === 'skipped'
            ? 'failed'
            : 'remaining';
    return {
      id: `page-${idx}-${p.url}`,
      label,
      sublabel: p.error || p.pageTitle || (p.depth === 1 ? 'Linked sub-page' : 'Queued URL'),
      metric:
        p.status === 'completed'
          ? `${p.assetCount} media`
          : p.status === 'failed'
            ? 'Blocked'
            : p.status === 'scanning'
              ? 'Scanning'
              : 'Queued',
      status,
    };
  });
}

export function deriveAudioAgentSteps(
  event: AudioBatchJobEvent | null,
  uploadProgress: number | null,
  queuedCount: number
): AgentStepItem[] {
  const items = event?.items ?? [];
  const total = Math.max(items.length, queuedCount, 1);
  const doneCount = items.filter((i) => i.status === 'ready').length;
  const failedCount = items.filter((i) => i.status === 'failed').length;
  const finished = doneCount + failedCount;
  const remaining = Math.max(0, total - finished);

  const isUploading = uploadProgress !== null;
  const stage = event?.stage ?? 'queued';
  const hasExtracting = items.some((i) => i.status === 'extracting');
  const hasProbing = items.some((i) => i.status === 'probing');

  const rank = (() => {
    if (isUploading) return 0;
    if (stage === 'completed') return 4;
    if (hasExtracting || finished > 0) return 2;
    if (hasProbing || stage === 'processing') return 1;
    return 0;
  })();

  const statusFor = (idx: number): AgentStepItem['status'] => {
    if (stage === 'failed' && idx === rank) return 'failed';
    if (stage === 'completed' || idx < rank) return 'done';
    if (idx === rank) return 'active';
    return 'remaining';
  };

  return [
    {
      id: 'upload',
      label: 'Upload Source Videos',
      detail: isUploading ? `${uploadProgress}% uploaded` : `${total} file${total === 1 ? '' : 's'} ready`,
      status: statusFor(0),
    },
    {
      id: 'probe',
      label: 'Probe Audio Codecs & Streams',
      detail: rank > 1 ? 'Codec layout verified' : 'Inspecting container streams',
      status: statusFor(1),
    },
    {
      id: 'extract',
      label: 'Stream-Copy / Transcode Tracks',
      detail:
        stage === 'completed'
          ? `${doneCount} extracted`
          : `${finished} done · ${remaining} remaining`,
      status: statusFor(2),
    },
    {
      id: 'package',
      label: 'Prepare Previews & ZIP Bundle',
      detail: stage === 'completed' ? 'Audio & ZIP ready' : 'Pending track completion',
      status: statusFor(3),
    },
  ];
}

export function deriveTranscriptAgentSteps(
  event: TranscriptBatchJobEvent | null,
  uploadProgress: number | null,
  queuedCount: number
): AgentStepItem[] {
  const items = event?.items ?? [];
  const total = Math.max(items.length, queuedCount, 1);
  const doneCount = items.filter((i) => i.status === 'ready').length;
  const failedCount = items.filter((i) => i.status === 'failed').length;
  const finished = doneCount + failedCount;
  const remaining = Math.max(0, total - finished);

  const isUploading = uploadProgress !== null;
  const stage = event?.stage ?? 'queued';
  const hasTranscribing = items.some((i) => i.status === 'transcribing');
  const hasProbing = items.some((i) => i.status === 'probing');

  const rank = (() => {
    if (isUploading) return 0;
    if (stage === 'completed') return 4;
    if (hasTranscribing || finished > 0) return 2;
    if (hasProbing || stage === 'processing') return 1;
    return 0;
  })();

  const statusFor = (idx: number): AgentStepItem['status'] => {
    if (stage === 'failed' && idx === rank) return 'failed';
    if (stage === 'completed' || idx < rank) return 'done';
    if (idx === rank) return 'active';
    return 'remaining';
  };

  return [
    {
      id: 'upload',
      label: 'Ingest Media & Subtitle Files',
      detail: isUploading ? `${uploadProgress}% uploaded` : `${total} file${total === 1 ? '' : 's'} queued`,
      status: statusFor(0),
    },
    {
      id: 'probe',
      label: 'Detect Embedded Subtitle Tracks',
      detail: rank > 1 ? 'Streams checked' : 'Scanning MKV/MP4 tracks',
      status: statusFor(1),
    },
    {
      id: 'transcribe',
      label: 'Parse Cues & Run Whisper ASR',
      detail:
        stage === 'completed'
          ? `${doneCount} file${doneCount === 1 ? '' : 's'} transcribed`
          : `${finished} done · ${remaining} remaining`,
      status: statusFor(2),
    },
    {
      id: 'sync',
      label: 'Synchronize Timestamps & Formatters',
      detail: stage === 'completed' ? '7 export formats ready' : 'Awaiting transcript cues',
      status: statusFor(3),
    },
  ];
}

export function deriveSceneExtractorAgentSteps(event: JobProgressEvent): AgentStepItem[] {
  const stage = event.stage;
  const rank = (() => {
    switch (stage) {
      case 'queued':
      case 'acquiring':
      case 'probing':
        return 0;
      case 'analyzing':
      case 'selecting':
        return 1;
      case 'extracting':
      case 'understanding':
        return 2;
      case 'voicing':
      case 'animating':
      case 'clipping':
      case 'cleaning':
        return 3;
      case 'completed':
        return 4;
      default:
        return 0;
    }
  })();

  const statusFor = (idx: number): AgentStepItem['status'] => {
    if (stage === 'failed' && idx === rank) return 'failed';
    if (stage === 'completed' || idx < rank) return 'done';
    if (idx === rank) return 'active';
    return 'remaining';
  };

  const framesDetail =
    typeof event.framesAnalyzed === 'number'
      ? `${event.framesAnalyzed}${event.totalFramesEstimated ? ` / ~${event.totalFramesEstimated}` : ''} frames`
      : 'Scanning pixel grid';

  const scenesDetail =
    typeof event.scenesExtracted === 'number'
      ? `${event.scenesExtracted}${event.totalScenesTarget ? ` / ${event.totalScenesTarget}` : ''} scenes`
      : 'Pending frame picks';

  return [
    {
      id: 'acquire',
      label: 'Acquire & Probe Source Video',
      detail: rank > 0 ? 'Stream metadata ready' : event.message,
      status: statusFor(0),
    },
    {
      id: 'analyze',
      label: 'Analyze Keyframes & Remove Blur',
      detail: rank >= 1 ? framesDetail : 'Queued after probe',
      status: statusFor(1),
    },
    {
      id: 'extract',
      label: 'Capture PNGs & Detect UI Titles',
      detail: rank >= 2 ? scenesDetail : 'Waiting for scene selection',
      status: statusFor(2),
    },
    {
      id: 'animate',
      label: 'Synthesize Voice-Over & Motion Video',
      detail:
        stage === 'completed'
          ? 'Studio deliverables ready'
          : rank === 3
            ? event.message
            : 'Queued final step',
      status: statusFor(3),
    },
  ];
}
