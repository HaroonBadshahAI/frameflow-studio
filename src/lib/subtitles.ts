export interface SubtitleCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface SubtitleTrack {
  id: string;
  label: string;
  language: string;
  source: 'uploaded' | 'embedded';
  cues: SubtitleCue[];
}

function parseTimestampTokenToSec(token: string): number | null {
  const cleaned = token.trim().replace(',', '.');
  const match = cleaned.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (!match) return null;

  const hasHours = typeof match[1] === 'string';
  const hours = hasHours ? Number.parseInt(match[1], 10) : 0;
  const mins = Number.parseInt(match[2], 10);
  const secs = Number.parseInt(match[3], 10);
  const msStr = (match[4] ?? '0').padEnd(3, '0').slice(0, 3);
  const ms = Number.parseInt(msStr, 10);

  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(mins) ||
    !Number.isFinite(secs) ||
    !Number.isFinite(ms) ||
    mins >= 60 ||
    secs >= 60
  ) {
    return null;
  }

  return Number((hours * 3600 + mins * 60 + secs + ms / 1000).toFixed(3));
}

function cleanCueText(lines: string[]): string {
  return lines
    .join('\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]+\}/g, '')
    .trim();
}

export function parseSubtitleText(raw: string): SubtitleCue[] {
  const normalized = raw.replace(/\uFEFF/g, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;

    const firstTrimmed = lines[0].trim();
    if (
      firstTrimmed.startsWith('WEBVTT') ||
      firstTrimmed.startsWith('NOTE') ||
      firstTrimmed.startsWith('STYLE') ||
      firstTrimmed.startsWith('REGION')
    ) {
      continue;
    }

    let timeLineIdx = -1;
    for (let i = 0; i < Math.min(2, lines.length); i++) {
      if (lines[i].includes('-->')) {
        timeLineIdx = i;
        break;
      }
    }
    if (timeLineIdx === -1) continue;

    const timeLine = lines[timeLineIdx];
    const arrowParts = timeLine.split('-->');
    if (arrowParts.length !== 2) continue;

    const startToken = arrowParts[0].trim().split(/\s+/)[0] ?? '';
    const endToken = arrowParts[1].trim().split(/\s+/)[0] ?? '';
    const startSec = parseTimestampTokenToSec(startToken);
    const endSec = parseTimestampTokenToSec(endToken);
    if (startSec === null || endSec === null || endSec <= startSec) continue;

    const text = cleanCueText(lines.slice(timeLineIdx + 1));
    if (!text) continue;

    cues.push({
      id: `cue-${cues.length + 1}-${Math.round(startSec * 1000)}`,
      startSec,
      endSec,
      text,
    });
  }

  return cues.sort((a, b) => a.startSec - b.startSec);
}

export function findActiveSubtitleCues(
  cues: SubtitleCue[],
  currentTimeSec: number
): SubtitleCue[] {
  if (!Number.isFinite(currentTimeSec) || cues.length === 0) return [];
  return cues.filter(
    (cue) => currentTimeSec >= cue.startSec && currentTimeSec <= cue.endSec
  );
}

function formatVttTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(
    secs
  ).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function cuesToWebVtt(cues: SubtitleCue[]): string {
  const body = cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatVttTime(cue.startSec)} --> ${formatVttTime(cue.endSec)}\n${cue.text}`
    )
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}
