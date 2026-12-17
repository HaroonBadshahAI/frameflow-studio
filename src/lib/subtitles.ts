import type { TranscriptExportFormat } from '../types/extraction.ts';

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
  source: 'uploaded' | 'embedded' | 'whisper';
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

function parseAssTimestampToSec(token: string): number | null {
  const match = token.trim().match(/^(\d+):(\d{2}):(\d{2})\.(\d{2})$/);
  if (!match) return null;
  const hours = Number.parseInt(match[1], 10);
  const mins = Number.parseInt(match[2], 10);
  const secs = Number.parseInt(match[3], 10);
  const cs = Number.parseInt(match[4], 10);
  if (mins >= 60 || secs >= 60) return null;
  return Number((hours * 3600 + mins * 60 + secs + cs / 100).toFixed(3));
}

function cleanCueText(lines: string[]): string {
  return lines
    .join('\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]+\}/g, '')
    .replace(/\\N/gi, '\n')
    .trim();
}

function parseAssSubtitles(normalized: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const lines = normalized.split('\n');
  let formatFields = [
    'Layer',
    'Start',
    'End',
    'Style',
    'Name',
    'MarginL',
    'MarginR',
    'MarginV',
    'Effect',
    'Text',
  ];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('Format:')) {
      const parsed = trimmed
        .slice('Format:'.length)
        .split(',')
        .map((s) => s.trim());
      if (parsed.length >= 4 && parsed.includes('Start') && parsed.includes('End')) {
        formatFields = parsed;
      }
      continue;
    }

    if (!trimmed.startsWith('Dialogue:')) continue;
    const rawBody = trimmed.slice('Dialogue:'.length).trimStart();
    const parts: string[] = [];
    let current = '';
    for (let i = 0; i < rawBody.length; i++) {
      if (rawBody[i] === ',' && parts.length < formatFields.length - 1) {
        parts.push(current.trim());
        current = '';
      } else {
        current += rawBody[i];
      }
    }
    parts.push(current);

    const startIdx = formatFields.indexOf('Start');
    const endIdx = formatFields.indexOf('End');
    const textIdx = formatFields.indexOf('Text');
    if (startIdx === -1 || endIdx === -1 || textIdx === -1) continue;

    const startSec = parseAssTimestampToSec(parts[startIdx] ?? '');
    const endSec = parseAssTimestampToSec(parts[endIdx] ?? '');
    if (startSec === null || endSec === null || endSec <= startSec) continue;

    const text = cleanCueText([parts[textIdx] ?? '']);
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

export function parseSubtitleText(raw: string): SubtitleCue[] {
  const normalized = raw.replace(/\uFEFF/g, '').replace(/\r\n?/g, '\n');

  if (
    normalized.includes('[Script Info]') ||
    normalized.includes('\nDialogue:') ||
    normalized.startsWith('Dialogue:')
  ) {
    const assCues = parseAssSubtitles(normalized);
    if (assCues.length > 0) return assCues;
  }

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

function splitTimeParts(sec: number) {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const hours = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return { hours, mins, secs, ms };
}

export function formatVttTime(sec: number): string {
  const { hours, mins, secs, ms } = splitTimeParts(sec);
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(
    secs
  ).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function formatSrtTime(sec: number): string {
  const { hours, mins, secs, ms } = splitTimeParts(sec);
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(
    secs
  ).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function formatAssTime(sec: number): string {
  const { hours, mins, secs, ms } = splitTimeParts(sec);
  const cs = Math.min(99, Math.floor(ms / 10));
  return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(
    2,
    '0'
  )}.${String(cs).padStart(2, '0')}`;
}

export function cuesToWebVtt(cues: SubtitleCue[]): string {
  const body = cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatVttTime(cue.startSec)} --> ${formatVttTime(cue.endSec)}\n${cue.text}`
    )
    .join('\n\n');
  return body ? `WEBVTT\n\n${body}\n` : 'WEBVTT\n\n';
}

export function cuesToSrt(cues: SubtitleCue[]): string {
  const body = cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatSrtTime(cue.startSec)} --> ${formatSrtTime(cue.endSec)}\n${cue.text}`
    )
    .join('\n\n');
  return body ? `${body}\n` : '';
}

export function cuesToAss(
  cues: SubtitleCue[],
  options?: { title?: string }
): string {
  const title = (options?.title || 'Extracted Subtitles').replace(/[\r\n]+/g, ' ');
  const header = [
    '[Script Info]',
    `Title: ${title}`,
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'PlayResX: 1920',
    'PlayResY: 1080',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Plus Jakarta Sans,52,&H00FFFFFF,&H000000FF,&H000F172A,&H99080C16,0,0,0,0,100,100,0,0,1,2.2,1,2,40,40,48,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const dialogues = cues.map((cue) => {
    const clean = cue.text.replace(/\r?\n/g, '\\N').trim();
    return `Dialogue: 0,${formatAssTime(cue.startSec)},${formatAssTime(
      cue.endSec
    )},Default,,0,0,0,,${clean}`;
  });

  return [...header, ...dialogues, ''].join('\n');
}

export function cuesToTxt(
  cues: SubtitleCue[],
  options?: { includeTimestamps?: boolean; title?: string }
): string {
  const includeTimestamps = options?.includeTimestamps ?? true;
  const lines: string[] = [];
  if (includeTimestamps && options?.title) {
    lines.push(options.title);
    lines.push('='.repeat(Math.min(64, Math.max(8, options.title.length))));
    lines.push('');
  }
  for (const cue of cues) {
    const trimmed = cue.text.trim();
    if (!trimmed) continue;
    if (includeTimestamps) {
      lines.push(
        `[${formatVttTime(cue.startSec)} - ${formatVttTime(cue.endSec)}] ${trimmed.replace(/\n+/g, ' ')}`
      );
    } else {
      lines.push(trimmed);
    }
  }
  return lines.join('\n') + (lines.length > 0 ? '\n' : '');
}

export function cuesToMarkdown(
  cues: SubtitleCue[],
  options?: { title?: string; language?: string; includeTimestamps?: boolean }
): string {
  const includeTimestamps = options?.includeTimestamps ?? true;
  const lines: string[] = [];
  lines.push(`# ${options?.title || 'Transcript'}`);
  if (options?.language) {
    lines.push('');
    lines.push(`- **Language:** ${options.language}`);
    lines.push(`- **Segments:** ${cues.length}`);
  }
  lines.push('');
  for (const cue of cues) {
    const trimmed = cue.text.trim();
    if (!trimmed) continue;
    if (includeTimestamps) {
      lines.push(
        `- **\`${formatVttTime(cue.startSec)} --> ${formatVttTime(cue.endSec)}\`** ${trimmed.replace(/\n+/g, ' ')}`
      );
    } else {
      lines.push(trimmed);
      lines.push('');
    }
  }
  return lines.join('\n').trimEnd() + '\n';
}

function escapeCsvCell(value: string): string {
  const needsFormulaGuard = /^[=+\-@\t\r]/.test(value);
  const safeValue = needsFormulaGuard ? `'${value}` : value;
  const escaped = safeValue.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function cuesToCsv(
  cues: SubtitleCue[],
  options?: { includeTimestamps?: boolean }
): string {
  const includeTimestamps = options?.includeTimestamps ?? true;
  if (!includeTimestamps) {
    const rows = [
      'index,text',
      ...cues.map((cue, idx) =>
        [
          String(idx + 1),
          escapeCsvCell(cue.text.replace(/\r?\n/g, ' ').trim()),
        ].join(',')
      ),
    ];
    return rows.join('\n') + '\n';
  }

  const rows = [
    'index,start_sec,end_sec,start_timestamp,end_timestamp,text',
    ...cues.map((cue, idx) =>
      [
        String(idx + 1),
        cue.startSec.toFixed(3),
        cue.endSec.toFixed(3),
        escapeCsvCell(formatVttTime(cue.startSec)),
        escapeCsvCell(formatVttTime(cue.endSec)),
        escapeCsvCell(cue.text.replace(/\r?\n/g, ' ')),
      ].join(',')
    ),
  ];
  return rows.join('\n') + '\n';
}

export function cuesToJson(
  cues: SubtitleCue[],
  options?: {
    title?: string;
    language?: string;
    source?: string;
    durationSec?: number;
    includeTimestamps?: boolean;
  }
): string {
  const includeTimestamps = options?.includeTimestamps ?? true;
  const payload: Record<string, unknown> = {
    title: options?.title || 'Transcript',
    language: options?.language || 'und',
    source: options?.source || 'transcript',
    ...(includeTimestamps ? { durationSec: options?.durationSec ?? null } : {}),
    includeTimestamps,
    segmentCount: cues.length,
    fullText: cues.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim(),
    segments: cues.map((cue, idx) =>
      includeTimestamps
        ? {
            index: idx + 1,
            startSec: Number(cue.startSec.toFixed(3)),
            endSec: Number(cue.endSec.toFixed(3)),
            startTimestamp: formatVttTime(cue.startSec),
            endTimestamp: formatVttTime(cue.endSec),
            text: cue.text,
          }
        : {
            index: idx + 1,
            text: cue.text,
          }
    ),
  };

  return JSON.stringify(payload, null, 2) + '\n';
}

export function exportTranscriptByFormat(
  cues: SubtitleCue[],
  format: TranscriptExportFormat,
  options?: {
    title?: string;
    language?: string;
    source?: string;
    durationSec?: number;
    subtitleOnly?: boolean;
    includeTimestamps?: boolean;
  }
): { content: string; mimeType: string; extension: string } {
  const includeTimestamps = options?.includeTimestamps ?? !options?.subtitleOnly;

  switch (format) {
    case 'txt':
      return {
        content: cuesToTxt(cues, {
          includeTimestamps,
          title: includeTimestamps ? options?.title : undefined,
        }),
        mimeType: 'text/plain; charset=utf-8',
        extension: 'txt',
      };
    case 'md':
      return {
        content: cuesToMarkdown(cues, {
          title: options?.title,
          language: options?.language,
          includeTimestamps,
        }),
        mimeType: 'text/markdown; charset=utf-8',
        extension: 'md',
      };
    case 'srt':
      return {
        content: cuesToSrt(cues),
        mimeType: 'application/x-subrip; charset=utf-8',
        extension: 'srt',
      };
    case 'vtt':
      return {
        content: cuesToWebVtt(cues),
        mimeType: 'text/vtt; charset=utf-8',
        extension: 'vtt',
      };
    case 'ass':
      return {
        content: cuesToAss(cues, { title: options?.title }),
        mimeType: 'text/plain; charset=utf-8',
        extension: 'ass',
      };
    case 'csv':
      return {
        content: cuesToCsv(cues, { includeTimestamps }),
        mimeType: 'text/csv; charset=utf-8',
        extension: 'csv',
      };
    case 'json':
      return {
        content: cuesToJson(cues, {
          ...options,
          includeTimestamps,
        }),
        mimeType: 'application/json; charset=utf-8',
        extension: 'json',
      };
  }
}

export const WHISPER_LANGUAGE_OPTIONS: Array<{ code: string; label: string }> = [
  { code: 'auto', label: 'Auto-detect language' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'nl', label: 'Dutch' },
  { code: 'pl', label: 'Polish' },
  { code: 'ru', label: 'Russian' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'ar', label: 'Arabic' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ur', label: 'Urdu' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'tr', label: 'Turkish' },
  { code: 'vi', label: 'Vietnamese' },
  { code: 'id', label: 'Indonesian' },
];
