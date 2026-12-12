import type { AudioBitrateOption, AudioOutputFormat } from '../types/extraction.ts';

export interface AudioFormatMeta {
  format: AudioOutputFormat;
  label: string;
  extension: string;
  mimeType: string;
  isLossless: boolean;
  supportsBitrate: boolean;
  defaultBitrate: AudioBitrateOption;
  compatibleSourceCodecs: readonly string[];
  description: string;
}

export const AUDIO_FORMAT_SPECS: Record<AudioOutputFormat, AudioFormatMeta> = {
  mp3: {
    format: 'mp3',
    label: 'MP3',
    extension: 'mp3',
    mimeType: 'audio/mpeg',
    isLossless: false,
    supportsBitrate: true,
    defaultBitrate: '192k',
    compatibleSourceCodecs: ['mp3'],
    description: 'Universal compressed audio for sharing and podcasts',
  },
  wav: {
    format: 'wav',
    label: 'WAV',
    extension: 'wav',
    mimeType: 'audio/wav',
    isLossless: true,
    supportsBitrate: false,
    defaultBitrate: 'lossless',
    compatibleSourceCodecs: ['pcm_s16le', 'pcm_s24le', 'pcm_f32le'],
    description: 'Uncompressed PCM audio for editing workflows',
  },
  m4a: {
    format: 'm4a',
    label: 'M4A',
    extension: 'm4a',
    mimeType: 'audio/mp4',
    isLossless: false,
    supportsBitrate: true,
    defaultBitrate: 'auto',
    compatibleSourceCodecs: ['aac', 'alac'],
    description: 'MP4 audio container, copies AAC directly without re-encoding',
  },
  aac: {
    format: 'aac',
    label: 'AAC',
    extension: 'aac',
    mimeType: 'audio/aac',
    isLossless: false,
    supportsBitrate: true,
    defaultBitrate: 'auto',
    compatibleSourceCodecs: ['aac'],
    description: 'Raw ADTS AAC stream, ideal for MP4/MOV stream extraction',
  },
  flac: {
    format: 'flac',
    label: 'FLAC',
    extension: 'flac',
    mimeType: 'audio/flac',
    isLossless: true,
    supportsBitrate: false,
    defaultBitrate: 'lossless',
    compatibleSourceCodecs: ['flac'],
    description: 'Lossless compressed audio preserving full waveform fidelity',
  },
  ogg: {
    format: 'ogg',
    label: 'OGG',
    extension: 'ogg',
    mimeType: 'audio/ogg',
    isLossless: false,
    supportsBitrate: true,
    defaultBitrate: '192k',
    compatibleSourceCodecs: ['vorbis', 'opus'],
    description: 'Open Vorbis/Opus container for web and game engines',
  },
};

export const AUDIO_BITRATE_OPTIONS: Array<{
  value: AudioBitrateOption;
  label: string;
  hint: string;
}> = [
  {
    value: 'auto',
    label: 'Auto (Copy stream when compatible)',
    hint: 'Zero quality loss & instant extraction if codec matches',
  },
  {
    value: '128k',
    label: '128 kbps (Compact)',
    hint: 'Smaller file size, good for speech',
  },
  {
    value: '192k',
    label: '192 kbps (Balanced)',
    hint: 'Clean stereo quality for music and voice',
  },
  {
    value: '256k',
    label: '256 kbps (High)',
    hint: 'High fidelity transparent compression',
  },
  {
    value: '320k',
    label: '320 kbps (Studio Max)',
    hint: 'Maximum lossy bitrate headroom',
  },
  {
    value: 'lossless',
    label: 'Lossless / Uncompressed',
    hint: 'Full bitrate preservation (for WAV / FLAC / Copy)',
  },
];

export const ALLOWED_AUDIO_SOURCE_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.m4v',
]);

export function canCopyAudioStream(
  sourceCodec: string | undefined,
  targetFormat: AudioOutputFormat,
  bitrateOption: AudioBitrateOption
): boolean {
  if (!sourceCodec) return false;
  if (bitrateOption !== 'auto' && bitrateOption !== 'lossless') {
    return false;
  }
  const normalizedCodec = sourceCodec.trim().toLowerCase();
  const meta = AUDIO_FORMAT_SPECS[targetFormat];
  return meta.compatibleSourceCodecs.includes(normalizedCodec);
}

export function buildAudioOutputFilename(
  originalName: string,
  targetFormat: AudioOutputFormat
): string {
  const dotIdx = originalName.lastIndexOf('.');
  const rawBase = dotIdx > 0 ? originalName.slice(0, dotIdx) : originalName;
  const safeBase =
    rawBase
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 56) || 'extracted_audio';
  return `${safeBase}.${AUDIO_FORMAT_SPECS[targetFormat].extension}`;
}

export function normalizeAudioFormat(raw: unknown): AudioOutputFormat {
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower in AUDIO_FORMAT_SPECS) {
      return lower as AudioOutputFormat;
    }
  }
  return 'mp3';
}

export function normalizeAudioBitrate(raw: unknown): AudioBitrateOption {
  if (
    raw === 'auto' ||
    raw === '128k' ||
    raw === '192k' ||
    raw === '256k' ||
    raw === '320k' ||
    raw === 'lossless'
  ) {
    return raw;
  }
  return 'auto';
}
