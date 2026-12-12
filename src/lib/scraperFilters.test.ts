import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deduplicateScrapedAssets,
  filterScrapedAssets,
  inferMediaTypeAndFormat,
  isPathAllowedByRobots,
  isPublicIpAddress,
  parseRobotsTxt,
  validatePublicHttpUrl,
} from './scraperFilters.ts';
import type { ScrapedMediaAsset } from '../types/extraction.ts';

test('validatePublicHttpUrl blocks private/loopback/internal hosts and allows standard public URLs', () => {
  assert.equal(validatePublicHttpUrl('https://example.com/gallery').valid, true);
  assert.equal(validatePublicHttpUrl('http://localhost:3000').valid, false);
  assert.equal(validatePublicHttpUrl('http://127.0.0.1/admin').valid, false);
  assert.equal(validatePublicHttpUrl('http://169.254.169.254/latest/meta-data/').valid, false);
  assert.equal(validatePublicHttpUrl('http://10.0.0.5/secret').valid, false);
  assert.equal(validatePublicHttpUrl('http://192.168.1.10/').valid, false);
  assert.equal(validatePublicHttpUrl('ftp://example.com/file.png').valid, false);
  assert.equal(validatePublicHttpUrl('https://user:pass@example.com/').valid, false);
  assert.equal(validatePublicHttpUrl('https://example.com:8443/').valid, false);
});

test('isPublicIpAddress rejects IPv6 loopback, ULA, link-local, and mapped private IPv4', () => {
  assert.equal(isPublicIpAddress('93.184.216.34'), true);
  assert.equal(isPublicIpAddress('127.0.0.1'), false);
  assert.equal(isPublicIpAddress('172.16.4.2'), false);
  assert.equal(isPublicIpAddress('::1'), false);
  assert.equal(isPublicIpAddress('fe80::1'), false);
  assert.equal(isPublicIpAddress('fd12:3456:789a::1'), false);
  assert.equal(isPublicIpAddress('::ffff:127.0.0.1'), false);
  assert.equal(isPublicIpAddress('::ffff:7f00:1'), false);
  assert.equal(isPublicIpAddress('2606:2800:220:1:248:1893:25c8:1946'), true);
});

test('parseRobotsTxt and isPathAllowedByRobots respect Disallow and Allow precedence', () => {
  const rules = parseRobotsTxt(
    `
User-agent: *
Disallow: /private/
Allow: /private/public-media/
`,
    'SceneExtractorBot'
  );
  assert.equal(isPathAllowedByRobots(rules, '/gallery/photo.png'), true);
  assert.equal(isPathAllowedByRobots(rules, '/private/secret.html'), false);
  assert.equal(isPathAllowedByRobots(rules, '/private/public-media/hero.jpg'), true);
});

test('inferMediaTypeAndFormat, deduplicateScrapedAssets, and filterScrapedAssets work accurately', () => {
  assert.deepEqual(inferMediaTypeAndFormat('https://cdn.site/hero.webp?v=1'), {
    mediaType: 'image',
    format: 'webp',
  });
  assert.deepEqual(inferMediaTypeAndFormat('https://cdn.site/clip.mov'), {
    mediaType: 'video',
    format: 'mov',
  });
  assert.equal(inferMediaTypeAndFormat('https://cdn.site/doc.pdf'), null);

  const sample: ScrapedMediaAsset[] = [
    {
      id: '1',
      url: 'https://cdn.site/a.jpg#hero',
      thumbnailUrl: 'https://cdn.site/a.jpg#hero',
      proxyUrl: '/api/scraper/jobs/j/asset/1',
      mediaType: 'image',
      format: 'jpg',
      filename: 'a.jpg',
      alt: 'Mountain sunrise',
      sourceTag: 'img',
    },
    {
      id: '2',
      url: 'https://cdn.site/a.jpg',
      thumbnailUrl: 'https://cdn.site/a.jpg',
      proxyUrl: '/api/scraper/jobs/j/asset/2',
      mediaType: 'image',
      format: 'jpg',
      filename: 'a.jpg',
      sourceTag: 'meta',
    },
    {
      id: '3',
      url: 'https://cdn.site/demo.mp4',
      thumbnailUrl: 'https://cdn.site/poster.png',
      proxyUrl: '/api/scraper/jobs/j/asset/3',
      mediaType: 'video',
      format: 'mp4',
      filename: 'demo.mp4',
      sourceTag: 'video',
    },
  ];

  const deduped = deduplicateScrapedAssets(sample);
  assert.equal(deduped.length, 2);

  const onlyVideos = filterScrapedAssets(deduped, { mediaType: 'video' });
  assert.equal(onlyVideos.length, 1);
  assert.equal(onlyVideos[0].format, 'mp4');

  const onlyJpg = filterScrapedAssets(deduped, { format: 'jpeg' });
  assert.equal(onlyJpg.length, 1);
  assert.equal(onlyJpg[0].id, '1');
});
