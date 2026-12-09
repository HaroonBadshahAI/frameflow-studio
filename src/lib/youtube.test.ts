import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTimestamp, parseYouTubeUrl } from './youtube';

test('parses standard watch, short, mobile, and embed YouTube URLs', () => {
  const ref = parseYouTubeUrl('https://youtu.be/bprl-MykwXQ?si=QUQncZzRuxp6kDIW');
  assert.equal(ref.valid, true);
  assert.equal(ref.videoId, 'bprl-MykwXQ');
  assert.equal(ref.canonicalUrl, 'https://www.youtube.com/watch?v=bprl-MykwXQ');

  const watch = parseYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s');
  assert.equal(watch.valid, true);
  assert.equal(watch.videoId, 'dQw4w9WgXcQ');

  const shorts = parseYouTubeUrl('youtube.com/shorts/AbCdEf12345');
  assert.equal(shorts.valid, true);
  assert.equal(shorts.videoId, 'AbCdEf12345');
});

test('rejects non-YouTube domains and unsafe URL schemes', () => {
  assert.equal(parseYouTubeUrl('http://127.0.0.1:8080/watch?v=bprl-MykwXQ').valid, false);
  assert.equal(parseYouTubeUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(parseYouTubeUrl('javascript:alert(1)').valid, false);
  assert.equal(parseYouTubeUrl('https://vimeo.com/123456').valid, false);
  assert.equal(parseYouTubeUrl('https://youtu.be/too-short').valid, false);
});

test('formats timestamps cleanly', () => {
  assert.equal(formatTimestamp(0), '00:00');
  assert.equal(formatTimestamp(65000), '01:05');
  assert.equal(formatTimestamp(3661000), '1:01:01');
});
