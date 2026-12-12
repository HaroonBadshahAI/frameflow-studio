import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_FORMAT_SPECS,
  buildAudioOutputFilename,
  canCopyAudioStream,
  normalizeAudioBitrate,
  normalizeAudioFormat,
} from './audioFormats.ts';

test('canCopyAudioStream copies matching codecs in auto or lossless mode without re-encoding', () => {
  assert.equal(canCopyAudioStream('aac', 'm4a', 'auto'), true);
  assert.equal(canCopyAudioStream('aac', 'aac', 'lossless'), true);
  assert.equal(canCopyAudioStream('mp3', 'mp3', 'auto'), true);
  assert.equal(canCopyAudioStream('vorbis', 'ogg', 'auto'), true);
  assert.equal(canCopyAudioStream('opus', 'ogg', 'auto'), true);
  assert.equal(canCopyAudioStream('flac', 'flac', 'lossless'), true);
  assert.equal(canCopyAudioStream('pcm_s16le', 'wav', 'auto'), true);

  // Explicit bitrate target requires re-encoding rather than raw copy
  assert.equal(canCopyAudioStream('mp3', 'mp3', '192k'), false);
  // Cross-format conversion requires transcoding
  assert.equal(canCopyAudioStream('aac', 'mp3', 'auto'), false);
  assert.equal(canCopyAudioStream(undefined, 'mp3', 'auto'), false);
});

test('buildAudioOutputFilename strips unsafe characters and applies target extension', () => {
  assert.equal(buildAudioOutputFilename('Demo Video (Final).mov', 'mp3'), 'Demo_Video_Final.mp3');
  assert.equal(buildAudioOutputFilename('walkthrough.mkv', 'flac'), 'walkthrough.flac');
  assert.equal(buildAudioOutputFilename('   .mp4', 'm4a'), 'extracted_audio.m4a');
});

test('normalizeAudioFormat and normalizeAudioBitrate clamp to supported values', () => {
  assert.equal(normalizeAudioFormat('FLAC'), 'flac');
  assert.equal(normalizeAudioFormat('unknown'), 'mp3');
  assert.equal(normalizeAudioBitrate('320k'), '320k');
  assert.equal(normalizeAudioBitrate('999k'), 'auto');
  assert.equal(AUDIO_FORMAT_SPECS.wav.isLossless, true);
  assert.equal(AUDIO_FORMAT_SPECS.ogg.mimeType, 'audio/ogg');
});
