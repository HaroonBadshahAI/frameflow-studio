import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cuesToWebVtt,
  findActiveSubtitleCues,
  parseSubtitleText,
} from './subtitles';

test('parseSubtitleText parses SRT format and strips inline HTML tags', () => {
  const srt = `1
00:00:01,250 --> 00:00:04,500
<i>Welcome</i> to the interactive player.

2
00:00:05,000 --> 00:00:08,750
Line one
Line two
`;
  const cues = parseSubtitleText(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startSec, 1.25);
  assert.equal(cues[0].endSec, 4.5);
  assert.equal(cues[0].text, 'Welcome to the interactive player.');
  assert.equal(cues[1].text, 'Line one\nLine two');
});

test('parseSubtitleText parses WebVTT including MM:SS.mmm timestamps and skips headers', () => {
  const vtt = `WEBVTT - Sample Track

NOTE Comment block should be ignored

STYLE
::cue { color: white; }

00:02.500 --> 00:05.000 align:center
First WebVTT caption

00:06.100 --> 00:09.200
Second caption
`;
  const cues = parseSubtitleText(vtt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startSec, 2.5);
  assert.equal(cues[0].endSec, 5);
  assert.equal(cues[0].text, 'First WebVTT caption');
  assert.equal(cues[1].startSec, 6.1);
});

test('findActiveSubtitleCues matches active cues accurately and cuesToWebVtt roundtrips', () => {
  const cues = parseSubtitleText(`1
00:00:01,000 --> 00:00:03,000
Step one

2
00:00:04,000 --> 00:00:06,500
Step two
`);

  assert.equal(findActiveSubtitleCues(cues, 0.5).length, 0);
  assert.equal(findActiveSubtitleCues(cues, 2.0)[0]?.text, 'Step one');
  assert.equal(findActiveSubtitleCues(cues, 3.5).length, 0);
  assert.equal(findActiveSubtitleCues(cues, 4.0)[0]?.text, 'Step two');

  const vttOut = cuesToWebVtt(cues);
  assert.ok(vttOut.startsWith('WEBVTT'));
  const reparsed = parseSubtitleText(vttOut);
  assert.equal(reparsed.length, 2);
  assert.equal(reparsed[1].endSec, 6.5);
});
