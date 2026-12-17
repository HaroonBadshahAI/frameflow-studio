import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cuesToWebVtt,
  exportTranscriptByFormat,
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

test('parseSubtitleText parses ASS/SSA Dialogue events and strips override tags', () => {
  const ass = `[Script Info]
Title: Demo

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:04.25,Default,,0,0,0,,{\\b1}Hello{\\b0} world\\NSecond line
`;
  const cues = parseSubtitleText(ass);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].startSec, 1.5);
  assert.equal(cues[0].endSec, 4.25);
  assert.equal(cues[0].text, 'Hello world\nSecond line');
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

test('exportTranscriptByFormat exports TXT, MD, SRT, VTT, ASS, CSV, and JSON cleanly', () => {
  const cues = [
    { id: 'c1', startSec: 1.0, endSec: 3.5, text: '=SUM(A1:A2) formula test' },
    { id: 'c2', startSec: 4.0, endSec: 6.0, text: 'Clean closing line' },
  ];

  const txt = exportTranscriptByFormat(cues, 'txt', { title: 'Demo' });
  assert.match(txt.content, /\[00:00:01\.000 - 00:00:03\.500\]/);

  const txtOnly = exportTranscriptByFormat(cues, 'txt', { subtitleOnly: true });
  assert.equal(txtOnly.content.includes('[00:00:01.000'), false);

  const md = exportTranscriptByFormat(cues, 'md', { title: 'Walkthrough', language: 'en' });
  assert.match(md.content, /^# Walkthrough/m);

  const srt = exportTranscriptByFormat(cues, 'srt');
  assert.match(srt.content, /00:00:01,000 --> 00:00:03,500/);

  const vtt = exportTranscriptByFormat(cues, 'vtt');
  assert.ok(vtt.content.startsWith('WEBVTT'));

  const ass = exportTranscriptByFormat(cues, 'ass', { title: 'Walkthrough' });
  assert.match(ass.content, /\[Script Info\]/);
  assert.match(ass.content, /Dialogue: 0,0:00:01\.00,0:00:03\.50/);

  const csv = exportTranscriptByFormat(cues, 'csv');
  assert.match(csv.content, /"'=SUM\(A1:A2\) formula test"/);

  const json = exportTranscriptByFormat(cues, 'json', { title: 'Demo', language: 'en' });
  const parsed = JSON.parse(json.content) as { segmentCount: number; fullText: string };
  assert.equal(parsed.segmentCount, 2);
  assert.match(parsed.fullText, /Clean closing line/);
});

test('exportTranscriptByFormat omits timestamps across TXT, MD, CSV, and JSON in clean mode', () => {
  const cues = [
    { id: 'c1', startSec: 1.0, endSec: 3.5, text: '=SUM(A1:A2) formula test' },
    { id: 'c2', startSec: 4.0, endSec: 6.0, text: 'Clean closing line' },
  ];

  const cleanTxt = exportTranscriptByFormat(cues, 'txt', {
    title: 'Demo',
    includeTimestamps: false,
  });
  assert.equal(cleanTxt.content, '=SUM(A1:A2) formula test\nClean closing line\n');

  const cleanMd = exportTranscriptByFormat(cues, 'md', {
    title: 'Walkthrough',
    language: 'en',
    subtitleOnly: true,
  });
  assert.equal(cleanMd.content.includes('-->'), false);
  assert.equal(cleanMd.content.includes('00:00:01'), false);
  assert.match(cleanMd.content, /Clean closing line/);

  const cleanCsv = exportTranscriptByFormat(cues, 'csv', {
    includeTimestamps: false,
  });
  assert.equal(cleanCsv.content.startsWith('index,text\n'), true);
  assert.equal(cleanCsv.content.includes('start_sec'), false);
  assert.equal(cleanCsv.content.includes('00:00:01'), false);
  assert.match(cleanCsv.content, /"'=SUM\(A1:A2\) formula test"/);

  const cleanJson = exportTranscriptByFormat(cues, 'json', {
    title: 'Demo',
    language: 'en',
    subtitleOnly: true,
  });
  const parsedClean = JSON.parse(cleanJson.content) as {
    includeTimestamps: boolean;
    durationSec?: number | null;
    segments: Array<Record<string, unknown>>;
  };
  assert.equal(parsedClean.includeTimestamps, false);
  assert.equal('durationSec' in parsedClean, false);
  assert.equal('startSec' in parsedClean.segments[0], false);
  assert.equal('startTimestamp' in parsedClean.segments[0], false);
  assert.equal(parsedClean.segments[1]?.text, 'Clean closing line');
});


