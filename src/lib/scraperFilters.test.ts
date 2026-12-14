import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScrapedAssetsCsv,
  deduplicateScrapedAssets,
  filterScrapedAssets,
  inferMediaTypeAndFormat,
  isLikelyWebPageUrl,
  isPathAllowedByRobots,
  isPublicIpAddress,
  parseBulkUrls,
  parseRobotsTxt,
  removeScrapedAssetsByIds,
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
      width: 1920,
      height: 1080,
      fileSizeBytes: 540000,
      sourceTag: 'img',
      sourcePageUrl: 'https://example.com/one',
      sourcePageTitle: 'Page One',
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
      sourcePageUrl: 'https://example.com/two',
    },
    {
      id: '3',
      url: 'https://cdn.site/demo.mp4',
      thumbnailUrl: 'https://cdn.site/poster.png',
      proxyUrl: '/api/scraper/jobs/j/asset/3',
      mediaType: 'video',
      format: 'mp4',
      filename: 'demo.mp4',
      width: 1280,
      height: 720,
      fileSizeBytes: 2400000,
      sourceTag: 'video',
      sourcePageUrl: 'https://example.com/two',
      sourcePageTitle: 'Page Two',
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

  const byPage = filterScrapedAssets(deduped, { sourcePageUrl: 'https://example.com/two' });
  assert.equal(byPage.length, 1);
  assert.equal(byPage[0].id, '3');

  const hdOnly = filterScrapedAssets(deduped, { minWidth: 1600 });
  assert.equal(hdOnly.length, 1);
  assert.equal(hdOnly[0].id, '1');

  const sortedLargest = filterScrapedAssets(deduped, { sortBy: 'largest' });
  assert.equal(sortedLargest[0].id, '3');
});

test('parseBulkUrls parses multiline and comma lists, deduplicates, enforces caps and SSRF validation', () => {
  const parsed = parseBulkUrls(
    `
    https://example.com/page-1#top
    wikipedia.org, https://example.com/page-1
    http://127.0.0.1:3000/secret
    ftp://bad.example.com/file
    https://wikimedia.org/portal
    `,
    2
  );
  assert.deepEqual(parsed.validUrls, [
    'https://example.com/page-1',
    'https://wikipedia.org/',
  ]);
  assert.equal(parsed.duplicatesRemoved, 1);
  assert.equal(parsed.truncatedCount, 1);
  assert.equal(parsed.invalidEntries.length, 2);
});

test('isLikelyWebPageUrl filters out static media and archive extensions', () => {
  assert.equal(isLikelyWebPageUrl(new URL('https://example.com/gallery/cars')), true);
  assert.equal(isLikelyWebPageUrl(new URL('https://example.com/about.html')), true);
  assert.equal(isLikelyWebPageUrl(new URL('https://example.com/photo.jpg')), false);
  assert.equal(isLikelyWebPageUrl(new URL('https://example.com/video.mp4')), false);
  assert.equal(isLikelyWebPageUrl(new URL('https://example.com/doc.pdf')), false);
});

test('buildScrapedAssetsCsv escapes commas and quotes properly', () => {
  const csv = buildScrapedAssetsCsv([
    {
      id: '1',
      url: 'https://example.com/hero.png',
      thumbnailUrl: 'https://example.com/hero.png',
      proxyUrl: '/api/scraper/jobs/j/asset/1',
      mediaType: 'image',
      format: 'png',
      filename: 'hero.png',
      alt: 'Hero, "Main" Banner',
      width: 1200,
      height: 800,
      fileSizeBytes: 12345,
      sourceTag: 'img',
      sourcePageUrl: 'https://example.com/',
      sourcePageTitle: 'Home',
    },
  ]);
  const lines = csv.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes('sourcePageUrl'));
  assert.ok(lines[1].includes('"Hero, ""Main"" Banner"'));
});

test('removeScrapedAssetsByIds removes single or multiple assets cleanly while preserving order', () => {
  const sample: ScrapedMediaAsset[] = [
    {
      id: 'img-1',
      url: 'https://example.com/1.png',
      thumbnailUrl: 'https://example.com/1.png',
      proxyUrl: '/api/scraper/jobs/j/asset/img-1',
      mediaType: 'image',
      format: 'png',
      filename: '1.png',
      sourceTag: 'img',
    },
    {
      id: 'vid-2',
      url: 'https://example.com/2.mp4',
      thumbnailUrl: 'https://example.com/2.mp4',
      proxyUrl: '/api/scraper/jobs/j/asset/vid-2',
      mediaType: 'video',
      format: 'mp4',
      filename: '2.mp4',
      sourceTag: 'video',
    },
    {
      id: 'img-3',
      url: 'https://example.com/3.webp',
      thumbnailUrl: 'https://example.com/3.webp',
      proxyUrl: '/api/scraper/jobs/j/asset/img-3',
      mediaType: 'image',
      format: 'webp',
      filename: '3.webp',
      sourceTag: 'img',
    },
  ];

  const afterSingle = removeScrapedAssetsByIds(sample, ['vid-2']);
  assert.deepEqual(
    afterSingle.map((a) => a.id),
    ['img-1', 'img-3']
  );
  assert.equal(sample.length, 3);

  const afterBulk = removeScrapedAssetsByIds(sample, ['img-1', 'img-3', 'unknown-id']);
  assert.deepEqual(
    afterBulk.map((a) => a.id),
    ['vid-2']
  );

  const unchanged = removeScrapedAssetsByIds(sample, []);
  assert.equal(unchanged.length, 3);
});


