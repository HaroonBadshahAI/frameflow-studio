import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { ZipArchive } from 'archiver';
import * as cheerio from 'cheerio';
import type { Response } from 'express';
import {
  canonicalizeAssetUrl,
  deduplicateScrapedAssets,
  inferMediaTypeAndFormat,
  isLikelyWebPageUrl,
  isPathAllowedByRobots,
  isPublicIpAddress,
  parseBulkUrls,
  parseRobotsTxt,
  removeScrapedAssetsByIds,
  type RobotsRule,
  validatePublicHttpUrl,
} from '../lib/scraperFilters.ts';
import { appendAgentLog } from '../lib/agentRuntime.ts';
import type {
  AgentLogEntry,
  ScrapedMediaAsset,
  ScrapedMediaFormat,
  ScrapedMediaType,
  ScraperJobEvent,
  ScraperJobOptions,
  ScraperPageResult,
} from '../types/extraction.ts';

const execFileAsync = promisify(execFile);

const SCRAPER_USER_AGENT =
  'SceneExtractorMediaBot/1.0 (+https://scene-extractor.local; respectful-media-indexer)';
const SCRAPER_JOB_TTL_MS = 20 * 60 * 1000;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
const MAX_BULK_PAGES = 25;
const MAX_ASSETS = 250;

export interface ScraperJobRecord {
  jobId: string;
  cancelled: boolean;
  abortController: AbortController;
  cleanupTimer?: NodeJS.Timeout;
  assetsById: Map<string, ScrapedMediaAsset>;
  latestEvent: ScraperJobEvent;
  options: Required<ScraperJobOptions>;
  initialPages: ScraperPageResult[];
}

const scraperJobs = new Map<string, ScraperJobRecord>();

async function assertPublicHostResolution(urlObj: URL): Promise<void> {
  const hostname = urlObj.hostname.replace(/^\[|\]$/g, '');
  if (!hostname) {
    throw new Error('URL hostname is missing.');
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error(`Could not resolve public DNS records for ${hostname}.`);
  }

  if (!addresses || addresses.length === 0) {
    throw new Error(`No DNS addresses returned for ${hostname}.`);
  }

  for (const record of addresses) {
    if (!isPublicIpAddress(record.address)) {
      throw new Error('Destination resolves to a private, loopback, or restricted IP address.');
    }
  }
}

async function safeFetchPublicResponse(
  rawUrl: string,
  options?: {
    method?: 'GET' | 'HEAD';
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxRedirects?: number;
    signal?: AbortSignal;
  }
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  const maxRedirects = options?.maxRedirects ?? 5;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = validatePublicHttpUrl(currentUrl);
    if (!check.valid) {
      throw new Error(check.error);
    }

    await assertPublicHostResolution(check.url);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 15000);
    const abortHandler = () => controller.abort();
    options?.signal?.addEventListener('abort', abortHandler, { once: true });

    try {
      const response = await fetch(check.url.toString(), {
        method: options?.method ?? 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': SCRAPER_USER_AGENT,
          Accept: options?.headers?.Accept ?? '*/*',
          ...options?.headers,
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error(`Received redirect (${response.status}) without Location header.`);
        }
        try {
          await response.body?.cancel();
        } catch {
          // Ignore body cancel
        }
        currentUrl = new URL(location, check.url).toString();
        continue;
      }

      return { response, finalUrl: check.url.toString() };
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', abortHandler);
    }
  }

  throw new Error('Exceeded maximum safe redirect hops.');
}

async function readResponseUpToLimit(
  response: globalThis.Response,
  maxBytes: number
): Promise<Buffer> {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore
    }
    throw new Error(`Remote file exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB safety limit.`);
  }

  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // Ignore
      }
      throw new Error(`Remote response exceeded the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB safety limit.`);
    }
    chunks.push(Buffer.from(value));
  }

  return Buffer.concat(chunks);
}

function detectAntiBotOrPaywall(status: number, htmlSnippet: string): string | null {
  if (status === 401) {
    return 'This webpage requires authentication (HTTP 401) and cannot be scraped.';
  }
  if (status === 403) {
    return 'Access to this webpage was denied by the site owner (HTTP 403).';
  }
  if (status === 429) {
    return 'The target website is rate-limiting automated requests (HTTP 429). Try again later.';
  }
  const lower = htmlSnippet.toLowerCase();
  if (
    lower.includes('cf-browser-verification') ||
    lower.includes('challenge-platform') ||
    lower.includes('g-recaptcha') ||
    lower.includes('hcaptcha')
  ) {
    return 'This page uses an automated bot/CAPTCHA challenge wall, which is respected and not bypassed.';
  }
  return null;
}

async function verifyRobotsPolicy(
  targetUrl: URL,
  robotsCache?: Map<string, RobotsRule[]>
): Promise<void> {
  const origin = targetUrl.origin;
  let rules: RobotsRule[] | undefined = robotsCache?.get(origin);

  if (!rules) {
    const robotsUrl = `${origin}/robots.txt`;
    try {
      const { response } = await safeFetchPublicResponse(robotsUrl, {
        timeoutMs: 6000,
        headers: { Accept: 'text/plain,*/*' },
      });
      if (!response.ok) {
        try {
          await response.body?.cancel();
        } catch {
          // Ignore
        }
        rules = [];
      } else {
        const buf = await readResponseUpToLimit(response, 256 * 1024);
        rules = parseRobotsTxt(buf.toString('utf8'), 'sceneextractor');
      }
    } catch {
      // Missing or unreachable robots.txt does not block standard public access
      rules = [];
    }
    robotsCache?.set(origin, rules);
  }

  const pathWithQuery = `${targetUrl.pathname || '/'}${targetUrl.search || ''}`;
  if (!isPathAllowedByRobots(rules, pathWithQuery)) {
    throw new Error(
      `This site's robots.txt policy disallows automated scraping of "${targetUrl.pathname || '/'}".`
    );
  }
}

function deriveSafeFilename(
  rawUrl: string,
  format: ScrapedMediaFormat,
  index: number
): string {
  try {
    const u = new URL(rawUrl);
    const base = path.basename(u.pathname) || `media_${index + 1}.${format}`;
    const cleaned = base
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    if (!cleaned) return `media_${index + 1}.${format}`;
    const ext = path.extname(cleaned).toLowerCase();
    return ext ? cleaned : `${cleaned}.${format}`;
  } catch {
    return `media_${index + 1}.${format}`;
  }
}

function parseSrcsetUrls(srcset: string): string[] {
  const entries = srcset
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const candidates: Array<{ url: string; score: number }> = [];
  for (const entry of entries) {
    const tokens = entry.split(/\s+/);
    const url = tokens[0];
    if (!url || url.startsWith('data:')) continue;
    const descriptor = tokens[1] ?? '';
    let score = 1;
    if (descriptor.endsWith('w')) {
      score = Number.parseInt(descriptor, 10) || 1;
    } else if (descriptor.endsWith('x')) {
      score = Math.round((Number.parseFloat(descriptor) || 1) * 1000);
    }
    candidates.push({ url, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates.map((c) => c.url);
}

function parseImageDimensionsFromBuffer(
  buf: Buffer,
  format: ScrapedMediaFormat
): { width?: number; height?: number } {
  try {
    if (format === 'png' && buf.length >= 24) {
      if (buf.readUInt32BE(0) === 0x89504e47) {
        return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
      }
    }
    if (format === 'gif' && buf.length >= 10) {
      const sig = buf.toString('ascii', 0, 3);
      if (sig === 'GIF') {
        return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
      }
    }
    if ((format === 'jpg' || format === 'jpeg') && buf.length >= 4) {
      let offset = 2;
      while (offset + 9 < buf.length) {
        if (buf[offset] !== 0xff) {
          offset++;
          continue;
        }
        const marker = buf[offset + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          const height = buf.readUInt16BE(offset + 5);
          const width = buf.readUInt16BE(offset + 7);
          return { width, height };
        }
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
          continue;
        }
        if (offset + 4 >= buf.length) break;
        const len = buf.readUInt16BE(offset + 2);
        if (len < 2) break;
        offset += 2 + len;
      }
    }
    if (format === 'webp' && buf.length >= 30) {
      if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
        const chunk = buf.toString('ascii', 12, 16);
        if (chunk === 'VP8X' && buf.length >= 30) {
          const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
          const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
          return { width, height };
        }
        if (chunk === 'VP8 ' && buf.length >= 30) {
          const width = buf.readUInt16LE(26) & 0x3fff;
          const height = buf.readUInt16LE(28) & 0x3fff;
          return { width, height };
        }
        if (chunk === 'VP8L' && buf.length >= 25) {
          const bits = buf.readUInt32LE(21);
          const width = (bits & 0x3fff) + 1;
          const height = ((bits >> 14) & 0x3fff) + 1;
          return { width, height };
        }
      }
    }
    if (format === 'svg') {
      const text = buf.toString('utf8', 0, Math.min(buf.length, 4096));
      const vbMatch = text.match(/viewBox=["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
      if (vbMatch) {
        const width = Math.round(Number.parseFloat(vbMatch[1]));
        const height = Math.round(Number.parseFloat(vbMatch[2]));
        if (width > 0 && height > 0) return { width, height };
      }
    }
  } catch {
    // Ignore header parse errors
  }
  return {};
}

function sanitizeSvgContent(rawSvg: string): string {
  return rawSvg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, 'blocked:');
}

async function probeImageAsset(asset: ScrapedMediaAsset): Promise<ScrapedMediaAsset | null> {
  try {
    const { response } = await safeFetchPublicResponse(asset.url, {
      method: 'GET',
      timeoutMs: 8000,
      headers: {
        Range: 'bytes=0-65535',
        Accept: 'image/*,*/*;q=0.8',
      },
    });

    if (!response.ok && response.status !== 206) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore
      }
      return null;
    }

    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (contentType?.startsWith('text/html')) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore
      }
      return null;
    }

    const inferred = inferMediaTypeAndFormat(asset.url, contentType);
    const contentRange = response.headers.get('content-range');
    let totalSize: number | undefined;
    if (contentRange) {
      const m = contentRange.match(/\/(\d+)$/);
      if (m) totalSize = Number.parseInt(m[1], 10);
    }
    if (!totalSize) {
      const cl = Number(response.headers.get('content-length'));
      if (Number.isFinite(cl) && cl > 0) totalSize = cl;
    }

    const chunkBuf = await readResponseUpToLimit(response, 128 * 1024);
    const format = inferred?.format ?? asset.format;
    const dims = parseImageDimensionsFromBuffer(chunkBuf, format);

    return {
      ...asset,
      mediaType: inferred?.mediaType ?? asset.mediaType,
      format,
      contentType: contentType || asset.contentType,
      fileSizeBytes: totalSize,
      width: dims.width ?? asset.width,
      height: dims.height ?? asset.height,
    };
  } catch {
    return asset;
  }
}

async function probeVideoAsset(
  asset: ScrapedMediaAsset,
  probeStreamDetails: boolean
): Promise<ScrapedMediaAsset | null> {
  try {
    const { response, finalUrl } = await safeFetchPublicResponse(asset.url, {
      method: 'HEAD',
      timeoutMs: 8000,
    });
    try {
      await response.body?.cancel();
    } catch {
      // Ignore
    }
    if (!response.ok) return asset;

    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (contentType?.startsWith('text/html')) return null;

    const cl = Number(response.headers.get('content-length'));
    const inferred = inferMediaTypeAndFormat(finalUrl, contentType);
    const updated: ScrapedMediaAsset = {
      ...asset,
      mediaType: inferred?.mediaType ?? 'video',
      format: inferred?.format ?? asset.format,
      contentType: contentType || asset.contentType,
      fileSizeBytes: Number.isFinite(cl) && cl > 0 ? cl : undefined,
    };

    if (probeStreamDetails) {
      try {
        const { stdout } = await execFileAsync(
          'ffprobe',
          ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', finalUrl],
          { timeout: 8000 }
        );
        const parsed = JSON.parse(stdout) as {
          streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
          format?: { duration?: string | number; size?: string | number };
        };
        const vStream = parsed.streams?.find((s) => s.codec_type === 'video');
        if (vStream?.width && vStream?.height) {
          updated.width = vStream.width;
          updated.height = vStream.height;
        }
        const dur = Number(parsed.format?.duration);
        if (Number.isFinite(dur) && dur > 0) {
          updated.durationSec = Number(dur.toFixed(2));
        }
        const fmtSize = Number(parsed.format?.size);
        if (!updated.fileSizeBytes && Number.isFinite(fmtSize) && fmtSize > 0) {
          updated.fileSizeBytes = fmtSize;
        }
      } catch {
        // Metadata probe failure does not hide valid video URL
      }
    }

    return updated;
  } catch {
    return asset;
  }
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, idx: number) => Promise<void>
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

function pushScraperLog(
  job: ScraperJobRecord,
  message: string,
  level: AgentLogEntry['level'] = 'info'
): void {
  const startedAt = job.latestEvent.startedAt ?? Date.now();
  const elapsedMs = Math.max(0, Date.now() - startedAt);
  job.latestEvent = {
    ...job.latestEvent,
    startedAt,
    logs: appendAgentLog(job.latestEvent.logs, message, level, elapsedMs),
  };
}

function updateScraperSnapshot(
  job: ScraperJobRecord,
  patch: Partial<ScraperJobEvent>,
  explicitLevel?: AgentLogEntry['level']
): void {
  const startedAt = job.latestEvent.startedAt ?? Date.now();
  const elapsedMs = Math.max(0, Date.now() - startedAt);
  const nextLevel: AgentLogEntry['level'] =
    explicitLevel ??
    (patch.stage === 'completed'
      ? 'done'
      : patch.stage === 'failed' || patch.stage === 'cancelled'
        ? 'warn'
        : 'info');

  const nextLogs = patch.message
    ? appendAgentLog(job.latestEvent.logs, patch.message, nextLevel, elapsedMs)
    : job.latestEvent.logs;

  job.latestEvent = {
    ...job.latestEvent,
    ...patch,
    jobId: job.jobId,
    startedAt,
    logs: nextLogs,
  };
}

function scheduleScraperCleanup(job: ScraperJobRecord, delayMs = SCRAPER_JOB_TTL_MS): void {
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  job.cleanupTimer = setTimeout(() => {
    scraperJobs.delete(job.jobId);
  }, delayMs);
  job.cleanupTimer.unref();
}

interface SinglePageScrapeResult {
  finalUrl: string;
  pageTitle: string;
  candidates: ScrapedMediaAsset[];
  subPageUrls: string[];
}

async function scrapeSinglePage(
  job: ScraperJobRecord,
  rawUrl: string,
  depth: number,
  robotsCache: Map<string, RobotsRule[]>
): Promise<SinglePageScrapeResult> {
  const parsedCheck = validatePublicHttpUrl(rawUrl);
  if (!parsedCheck.valid) {
    throw new Error(parsedCheck.error);
  }

  await assertPublicHostResolution(parsedCheck.url);
  await verifyRobotsPolicy(parsedCheck.url, robotsCache);
  if (job.cancelled) {
    throw new Error('Scrape cancelled.');
  }

  const { response, finalUrl } = await safeFetchPublicResponse(parsedCheck.url.toString(), {
    method: 'GET',
    timeoutMs: 15000,
    signal: job.abortController.signal,
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
  });

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  const htmlBuf = await readResponseUpToLimit(response, MAX_HTML_BYTES);
  const htmlText = htmlBuf.toString('utf8');

  const blockedReason = detectAntiBotOrPaywall(response.status, htmlText.slice(0, 8192));
  if (blockedReason) {
    throw new Error(blockedReason);
  }
  if (!response.ok) {
    throw new Error(`Website responded with HTTP status ${response.status}.`);
  }

  let pageTitle = parsedCheck.url.hostname;
  const candidates: ScrapedMediaAsset[] = [];
  const subPageUrls: string[] = [];
  const seenSubPages = new Set<string>();
  const finalOriginHost = new URL(finalUrl).hostname.toLowerCase();

  const addCandidate = (
    rawRef: string | undefined,
    sourceTag: ScrapedMediaAsset['sourceTag'],
    opts?: {
      alt?: string;
      thumbnailUrl?: string;
      width?: number;
      height?: number;
      forceType?: ScrapedMediaType;
    }
  ) => {
    if (!rawRef) return;
    const trimmed = rawRef.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return;

    let resolved: URL;
    try {
      resolved = new URL(trimmed, finalUrl);
    } catch {
      return;
    }

    const validation = validatePublicHttpUrl(resolved.toString());
    if (!validation.valid) return;

    const inferred = inferMediaTypeAndFormat(resolved.toString());
    if (!inferred) return;
    if (opts?.forceType && inferred.mediaType !== opts.forceType) return;
    if (!job.options.includeImages && inferred.mediaType === 'image') return;
    if (!job.options.includeVideos && inferred.mediaType === 'video') return;

    const id = `asset-${crypto.randomUUID().slice(0, 10)}`;
    const safeUrl = resolved.toString();
    candidates.push({
      id,
      url: safeUrl,
      thumbnailUrl:
        inferred.mediaType === 'video' ? opts?.thumbnailUrl || '' : safeUrl,
      proxyUrl: `/api/scraper/jobs/${job.jobId}/asset/${id}`,
      mediaType: inferred.mediaType,
      format: inferred.format,
      filename: deriveSafeFilename(safeUrl, inferred.format, candidates.length),
      alt: opts?.alt?.trim().slice(0, 140) || undefined,
      width: opts?.width,
      height: opts?.height,
      sourceTag,
      sourcePageUrl: finalUrl,
      sourcePageTitle: pageTitle,
    });
  };

  if (
    contentType.includes('html') ||
    htmlText.includes('<html') ||
    htmlText.includes('<img') ||
    htmlText.includes('<video')
  ) {
    const $ = cheerio.load(htmlText);
    const rawTitle = $('title').first().text().trim();
    if (rawTitle) pageTitle = rawTitle.slice(0, 120);

    $('img').each((_i, el) => {
      const $el = $(el);
      const alt = $el.attr('alt') || $el.attr('title');
      const w = Number($el.attr('width'));
      const h = Number($el.attr('height'));
      const dims = {
        alt,
        width: Number.isFinite(w) && w > 0 ? w : undefined,
        height: Number.isFinite(h) && h > 0 ? h : undefined,
      };
      const srcset = $el.attr('srcset') || $el.attr('data-srcset');
      if (srcset) {
        const urls = parseSrcsetUrls(srcset);
        if (urls[0]) addCandidate(urls[0], 'img', dims);
      }
      addCandidate($el.attr('src'), 'img', dims);
      addCandidate($el.attr('data-src'), 'img', dims);
      addCandidate($el.attr('data-original'), 'img', dims);
    });

    $('picture source').each((_i, el) => {
      const $el = $(el);
      const srcset = $el.attr('srcset');
      if (srcset) {
        for (const url of parseSrcsetUrls(srcset).slice(0, 1)) {
          addCandidate(url, 'picture');
        }
      }
      addCandidate($el.attr('src'), 'picture');
    });

    $('video').each((_i, el) => {
      const $el = $(el);
      const posterRaw = $el.attr('poster');
      let resolvedPoster = '';
      if (posterRaw && !posterRaw.startsWith('data:')) {
        try {
          const pUrl = new URL(posterRaw, finalUrl);
          if (validatePublicHttpUrl(pUrl.toString()).valid) {
            resolvedPoster = pUrl.toString();
            addCandidate(resolvedPoster, 'video', {
              alt: 'Video poster thumbnail',
              forceType: 'image',
            });
          }
        } catch {
          // Ignore malformed poster
        }
      }
      addCandidate($el.attr('src'), 'video', { thumbnailUrl: resolvedPoster });
      $el.find('source').each((_j, srcEl) => {
        addCandidate($(srcEl).attr('src'), 'video', { thumbnailUrl: resolvedPoster });
      });
    });

    $('video source').each((_i, el) => {
      addCandidate($(el).attr('src'), 'video');
    });

    $(
      'meta[property="og:image"], meta[property="og:image:secure_url"], meta[property="og:video"], meta[property="og:video:url"], meta[name="twitter:image"], meta[name="twitter:image:src"]'
    ).each((_i, el) => {
      addCandidate($(el).attr('content'), 'meta');
    });

    $('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="image_src"]').each((_i, el) => {
      addCandidate($(el).attr('href'), 'link');
    });

    $('[style]').each((_i, el) => {
      const styleVal = $(el).attr('style') || '';
      const matches = styleVal.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi);
      for (const m of matches) {
        addCandidate(m[2], 'style');
      }
    });

    $('a[href]').each((_i, el) => {
      const href = $(el).attr('href');
      addCandidate(href, 'link');

      if (job.options.crawlSubPages && depth === 0 && href) {
        const trimmedHref = href.trim();
        if (
          !trimmedHref ||
          trimmedHref.startsWith('#') ||
          trimmedHref.startsWith('mailto:') ||
          trimmedHref.startsWith('tel:') ||
          trimmedHref.startsWith('javascript:')
        ) {
          return;
        }
        try {
          const subUrl = new URL(trimmedHref, finalUrl);
          if (
            subUrl.hostname.toLowerCase() === finalOriginHost &&
            isLikelyWebPageUrl(subUrl) &&
            validatePublicHttpUrl(subUrl.toString()).valid
          ) {
            const canonicalSub = canonicalizeAssetUrl(subUrl.toString());
            if (
              canonicalSub !== canonicalizeAssetUrl(finalUrl) &&
              !seenSubPages.has(canonicalSub)
            ) {
              seenSubPages.add(canonicalSub);
              subPageUrls.push(canonicalSub);
            }
          }
        } catch {
          // Ignore malformed link
        }
      }
    });
  } else {
    // Direct media link
    addCandidate(finalUrl, 'meta');
  }

  return { finalUrl, pageTitle, candidates, subPageUrls };
}

async function runScraperJob(job: ScraperJobRecord): Promise<void> {
  try {
    const robotsCache = new Map<string, RobotsRule[]>();
    const pageRecords = [...job.initialPages];
    const seedQueue = pageRecords
      .map((p, index) => ({ url: p.url, index, depth: 0 }))
      .filter((entry) => pageRecords[entry.index].status === 'queued');

    const visitedCanonical = new Set<string>(
      seedQueue.map((entry) => canonicalizeAssetUrl(entry.url))
    );

    const allCandidates: ScrapedMediaAsset[] = [];
    const maxTotalPages = Math.max(
      seedQueue.length,
      Math.min(MAX_BULK_PAGES, job.options.maxPages)
    );
    const isSingleSeed = pageRecords.length === 1 && !job.options.crawlSubPages;
    const discoveredSubQueue: Array<{ url: string; index: number; depth: number }> = [];

    const countCompleted = () =>
      pageRecords.filter(
        (p) => p.status === 'completed' || p.status === 'failed' || p.status === 'skipped'
      ).length;

    const refreshPageProgress = (stage: ScraperJobEvent['stage'], message: string) => {
      const done = countCompleted();
      const total = Math.max(1, pageRecords.length);
      const pct = Math.min(68, 12 + Math.round((done / total) * 54));
      updateScraperSnapshot(job, {
        stage,
        progress: pct,
        message,
        totalPages: pageRecords.length,
        completedPages: done,
        pages: [...pageRecords],
      });
    };

    refreshPageProgress(
      'fetching',
      pageRecords.length > 1
        ? `Scanning ${seedQueue.length} webpages concurrently…`
        : `Fetching webpage HTML from ${new URL(seedQueue[0].url).hostname}…`
    );

    const processPageEntry = async (entry: { url: string; index: number; depth: number }) => {
      if (job.cancelled) return;
      pageRecords[entry.index] = {
        ...pageRecords[entry.index],
        status: 'scanning',
        depth: entry.depth,
      };
      refreshPageProgress(
        'fetching',
        `Scanning ${pageRecords[entry.index].url} (${countCompleted()}/${pageRecords.length})…`
      );

      try {
        const result = await scrapeSinglePage(job, entry.url, entry.depth, robotsCache);
        if (job.cancelled) return;

        allCandidates.push(...result.candidates);

        if (job.options.crawlSubPages && entry.depth === 0) {
          for (const subUrl of result.subPageUrls) {
            if (pageRecords.length >= maxTotalPages) break;
            if (visitedCanonical.has(subUrl)) continue;
            visitedCanonical.add(subUrl);
            const subIdx = pageRecords.length;
            pageRecords.push({
              url: subUrl,
              status: 'queued',
              assetCount: 0,
              depth: 1,
            });
            discoveredSubQueue.push({ url: subUrl, index: subIdx, depth: 1 });
          }
        }

        pageRecords[entry.index] = {
          ...pageRecords[entry.index],
          finalUrl: result.finalUrl,
          pageTitle: result.pageTitle,
          status: 'completed',
          assetCount: result.candidates.length,
          discoveredLinksCount: result.subPageUrls.length,
          depth: entry.depth,
        };
        pushScraperLog(
          job,
          `✓ ${new URL(result.finalUrl).hostname} — ${result.candidates.length} media resource${result.candidates.length === 1 ? '' : 's'}`,
          'done'
        );
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Unable to fetch webpage.';
        if (isSingleSeed) {
          throw err;
        }
        pageRecords[entry.index] = {
          ...pageRecords[entry.index],
          status: 'failed',
          assetCount: 0,
          depth: entry.depth,
          error: errMsg,
        };
        pushScraperLog(job, `! ${pageRecords[entry.index].url}: ${errMsg}`, 'warn');
      }

      refreshPageProgress(
        'parsing',
        `Scanned ${countCompleted()} of ${pageRecords.length} pages · ${allCandidates.length} media links discovered…`
      );
    };

    await runWithConcurrency(seedQueue, 3, processPageEntry);
    if (job.cancelled) return;

    if (job.options.crawlSubPages && discoveredSubQueue.length > 0) {
      await runWithConcurrency(discoveredSubQueue, 3, processPageEntry);
      if (job.cancelled) return;
    }

    const totalRawBeforeDedup = allCandidates.length;
    const deduped = (
      job.options.deduplicateAcrossPages
        ? deduplicateScrapedAssets(allCandidates)
        : allCandidates
    ).slice(0, MAX_ASSETS);

    const firstSuccessPage = pageRecords.find((p) => p.status === 'completed');
    const summaryTitle =
      pageRecords.length > 1
        ? `Bulk Scan (${pageRecords.filter((p) => p.status === 'completed').length}/${pageRecords.length} pages succeeded)`
        : firstSuccessPage?.pageTitle || job.latestEvent.targetUrl;

    if (deduped.length === 0) {
      updateScraperSnapshot(job, {
        stage: 'completed',
        progress: 100,
        finalUrl: firstSuccessPage?.finalUrl,
        pageTitle: summaryTitle,
        totalPages: pageRecords.length,
        completedPages: countCompleted(),
        totalRawAssetsBeforeDedup: totalRawBeforeDedup,
        pages: [...pageRecords],
        assets: [],
        message:
          pageRecords.length > 1
            ? `Scanned ${pageRecords.length} links, but no publicly accessible matching media assets were found.`
            : 'Page scanned cleanly, but no publicly accessible images or videos were found.',
      });
      return;
    }

    updateScraperSnapshot(job, {
      stage: 'probing',
      progress: 72,
      probedCount: 0,
      finalUrl: firstSuccessPage?.finalUrl,
      pageTitle: summaryTitle,
      totalPages: pageRecords.length,
      completedPages: countCompleted(),
      totalRawAssetsBeforeDedup: totalRawBeforeDedup,
      pages: [...pageRecords],
      assets: deduped,
      message: `Inspecting dimensions & file sizes for ${deduped.length} media assets…`,
    });

    const probedAssets: ScrapedMediaAsset[] = [];
    let videoProbes = 0;
    let probedDone = 0;

    await runWithConcurrency(deduped, 6, async (asset) => {
      if (job.cancelled) return;
      if (asset.mediaType === 'image') {
        const probed = await probeImageAsset(asset);
        if (probed) probedAssets.push(probed);
      } else {
        const shouldDeepProbe = videoProbes < 12;
        if (shouldDeepProbe) videoProbes++;
        const probed = await probeVideoAsset(asset, shouldDeepProbe);
        if (probed) probedAssets.push(probed);
      }
      probedDone++;
      if (!job.cancelled) {
        const shouldEmitLog = probedDone === deduped.length || probedDone % 4 === 0;
        updateScraperSnapshot(job, {
          stage: 'probing',
          probedCount: probedDone,
          progress: Math.min(97, 72 + Math.round((probedDone / deduped.length) * 25)),
          ...(shouldEmitLog
            ? {
                message: `Inspected ${probedDone} of ${deduped.length} assets (${deduped.length - probedDone} remaining)…`,
              }
            : {}),
        });
      }
    });

    if (job.cancelled) return;

    const orderMap = new Map(deduped.map((item, i) => [item.id, i]));
    probedAssets.sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));

    job.assetsById.clear();
    for (const item of probedAssets) {
      job.assetsById.set(item.id, item);
    }

    const imgCount = probedAssets.filter((a) => a.mediaType === 'image').length;
    const vidCount = probedAssets.filter((a) => a.mediaType === 'video').length;
    const succeededPages = pageRecords.filter((p) => p.status === 'completed').length;

    updateScraperSnapshot(job, {
      stage: 'completed',
      progress: 100,
      finalUrl: firstSuccessPage?.finalUrl,
      pageTitle: summaryTitle,
      totalPages: pageRecords.length,
      completedPages: countCompleted(),
      totalRawAssetsBeforeDedup: totalRawBeforeDedup,
      pages: [...pageRecords],
      assets: probedAssets,
      message:
        pageRecords.length > 1
          ? `Discovered ${imgCount} image${imgCount === 1 ? '' : 's'} and ${vidCount} video clip${vidCount === 1 ? '' : 's'} across ${succeededPages}/${pageRecords.length} pages.`
          : `Discovered ${imgCount} image${imgCount === 1 ? '' : 's'} and ${vidCount} video clip${vidCount === 1 ? '' : 's'}.`,
    });
  } catch (err) {
    if (job.cancelled) {
      updateScraperSnapshot(job, {
        stage: 'cancelled',
        message: 'Website scrape cancelled.',
      });
      return;
    }
    updateScraperSnapshot(job, {
      stage: 'failed',
      progress: 100,
      message: err instanceof Error ? err.message : 'Unable to scrape webpage media.',
      error: err instanceof Error ? err.message : 'Unable to scrape webpage media.',
    });
  }
}

export function startScraperJob(
  rawUrlOrList: string | string[],
  rawOptions?: ScraperJobOptions
): { job?: ScraperJobRecord; error?: string } {
  const options: Required<ScraperJobOptions> = {
    crawlSubPages: Boolean(rawOptions?.crawlSubPages),
    maxPages: Math.max(1, Math.min(MAX_BULK_PAGES, Number(rawOptions?.maxPages) || 10)),
    includeImages: rawOptions?.includeImages !== false,
    includeVideos: rawOptions?.includeVideos !== false,
    deduplicateAcrossPages: rawOptions?.deduplicateAcrossPages !== false,
  };

  if (!options.includeImages && !options.includeVideos) {
    return { error: 'Enable at least Images or Videos to scrape media.' };
  }

  let initialPages: ScraperPageResult[] = [];
  let validTargetUrls: string[] = [];

  if (typeof rawUrlOrList === 'string') {
    const trimmed = rawUrlOrList.trim();
    const isMultiLineOrDelimited = /[\r\n,;]/.test(trimmed);
    if (!isMultiLineOrDelimited) {
      const validation = validatePublicHttpUrl(trimmed);
      if (!validation.valid) {
        return { error: validation.error };
      }
      const canonical = canonicalizeAssetUrl(validation.url.toString());
      validTargetUrls = [canonical];
      initialPages = [{ url: canonical, status: 'queued', assetCount: 0, depth: 0 }];
    } else {
      const parsed = parseBulkUrls(trimmed, MAX_BULK_PAGES);
      validTargetUrls = parsed.validUrls;
      initialPages = [
        ...parsed.validUrls.map(
          (u): ScraperPageResult => ({ url: u, status: 'queued', assetCount: 0, depth: 0 })
        ),
        ...parsed.invalidEntries.map(
          (inv): ScraperPageResult => ({
            url: inv.raw,
            status: 'failed',
            assetCount: 0,
            depth: 0,
            error: inv.error,
          })
        ),
      ];
    }
  } else {
    const joined = rawUrlOrList.join('\n');
    const parsed = parseBulkUrls(joined, MAX_BULK_PAGES);
    validTargetUrls = parsed.validUrls;
    initialPages = [
      ...parsed.validUrls.map(
        (u): ScraperPageResult => ({ url: u, status: 'queued', assetCount: 0, depth: 0 })
      ),
      ...parsed.invalidEntries.map(
        (inv): ScraperPageResult => ({
          url: inv.raw,
          status: 'failed',
          assetCount: 0,
          depth: 0,
          error: inv.error,
        })
      ),
    ];
  }

  if (validTargetUrls.length === 0) {
    return {
      error:
        initialPages[0]?.error ||
        'Please provide at least one valid public HTTP/HTTPS website URL.',
    };
  }

  const jobId = crypto.randomUUID();
  const startedAt = Date.now();
  const initialMessage =
    validTargetUrls.length > 1
      ? `Preparing bulk scan of ${validTargetUrls.length} links…`
      : 'Preparing webpage scan…';

  const job: ScraperJobRecord = {
    jobId,
    cancelled: false,
    abortController: new AbortController(),
    assetsById: new Map(),
    options,
    initialPages,
    latestEvent: {
      jobId,
      stage: 'queued',
      progress: 4,
      message: initialMessage,
      targetUrl: validTargetUrls[0],
      targetUrls: validTargetUrls,
      crawlSubPages: options.crawlSubPages,
      totalPages: initialPages.length,
      completedPages: initialPages.filter((p) => p.status === 'failed').length,
      probedCount: 0,
      pages: initialPages,
      assets: [],
      startedAt,
      logs: appendAgentLog([], initialMessage, 'info', 0),
    },
  };

  scraperJobs.set(jobId, job);
  scheduleScraperCleanup(job);
  void runScraperJob(job);
  return { job };
}

export function getScraperJob(jobId: string): ScraperJobRecord | undefined {
  if (!UUID_REGEX.test(jobId)) return undefined;
  return scraperJobs.get(jobId);
}

export function cancelScraperJob(jobId: string): boolean {
  const job = getScraperJob(jobId);
  if (!job) return false;
  job.cancelled = true;
  job.abortController.abort();
  updateScraperSnapshot(job, {
    stage: 'cancelled',
    message: 'Website scrape cancelled.',
  });
  return true;
}

export function deleteScraperJob(jobId: string): boolean {
  const job = getScraperJob(jobId);
  if (!job) return false;
  job.cancelled = true;
  job.abortController.abort();
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  scraperJobs.delete(jobId);
  return true;
}

export function deleteScrapedAssets(
  jobId: string,
  assetIds: string[]
): {
  deletedCount: number;
  assets?: ScrapedMediaAsset[];
  message?: string;
  error?: string;
} {
  const job = getScraperJob(jobId);
  if (!job) {
    return { deletedCount: 0, error: 'Scraper session not found or expired.' };
  }

  let deletedCount = 0;
  for (const id of assetIds) {
    if (job.assetsById.delete(id)) {
      deletedCount++;
    }
  }

  if (deletedCount === 0) {
    return { deletedCount: 0, error: 'Scraped media asset not found.' };
  }

  const remainingAssets = removeScrapedAssetsByIds(job.latestEvent.assets, assetIds);
  const imgCount = remainingAssets.filter((a) => a.mediaType === 'image').length;
  const vidCount = remainingAssets.filter((a) => a.mediaType === 'video').length;
  const succeededPages = job.latestEvent.pages.filter((p) => p.status === 'completed').length;
  const totalPages = job.latestEvent.pages.length;

  const message =
    remainingAssets.length === 0
      ? 'All scraped media assets were removed.'
      : totalPages > 1
        ? `Discovered ${imgCount} image${imgCount === 1 ? '' : 's'} and ${vidCount} video clip${vidCount === 1 ? '' : 's'} across ${succeededPages}/${totalPages} pages.`
        : `Discovered ${imgCount} image${imgCount === 1 ? '' : 's'} and ${vidCount} video clip${vidCount === 1 ? '' : 's'}.`;

  job.latestEvent = {
    ...job.latestEvent,
    assets: remainingAssets,
    message,
  };

  return {
    deletedCount,
    assets: remainingAssets,
    message,
  };
}

async function fetchSafeAssetBuffer(asset: ScrapedMediaAsset): Promise<{
  buffer: Buffer;
  contentType: string;
}> {
  const maxBytes = asset.mediaType === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  const { response } = await safeFetchPublicResponse(asset.url, {
    method: 'GET',
    timeoutMs: 20000,
  });

  if (!response.ok) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore
    }
    throw new Error(`Remote server returned status ${response.status}`);
  }

  let buffer = await readResponseUpToLimit(response, maxBytes);
  let contentType =
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ||
    asset.contentType ||
    (asset.mediaType === 'video' ? `video/${asset.format === 'mov' ? 'quicktime' : asset.format}` : `image/${asset.format === 'svg' ? 'svg+xml' : asset.format === 'jpg' ? 'jpeg' : asset.format}`);

  if (asset.format === 'svg' || contentType === 'image/svg+xml') {
    contentType = 'image/svg+xml';
    buffer = Buffer.from(sanitizeSvgContent(buffer.toString('utf8')), 'utf8');
  }

  return { buffer, contentType };
}

export async function streamScrapedAssetProxy(
  jobId: string,
  assetId: string,
  download: boolean,
  res: Response
): Promise<void> {
  const job = getScraperJob(jobId);
  const asset = job?.assetsById.get(assetId);
  if (!job || !asset) {
    res.status(404).json({ error: 'Scraped media asset not found or expired.' });
    return;
  }

  try {
    const { buffer, contentType } = await fetchSafeAssetBuffer(asset);
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (contentType === 'image/svg+xml') {
      res.setHeader('Content-Security-Policy', 'sandbox');
    }
    if (download) {
      res.setHeader('Content-Disposition', `attachment; filename="${asset.filename}"`);
    }
    res.send(buffer);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch remote media asset.',
      });
    }
  }
}

export async function streamScrapedAssetsZip(
  jobId: string,
  assetIds: string[] | undefined,
  res: Response
): Promise<void> {
  const job = getScraperJob(jobId);
  if (!job) {
    res.status(404).json({ error: 'Scraper session not found or expired.' });
    return;
  }

  const allAssets = Array.from(job.assetsById.values());
  const selectedSet = assetIds && assetIds.length > 0 ? new Set(assetIds) : null;
  const targets = selectedSet ? allAssets.filter((a) => selectedSet.has(a.id)) : allAssets;

  if (targets.length === 0) {
    res.status(400).json({ error: 'No scraped assets selected for ZIP download.' });
    return;
  }

  const hostSlug = (() => {
    if (job.latestEvent.pages.length > 1) {
      return 'bulk_scraped';
    }
    try {
      return new URL(job.latestEvent.finalUrl || job.latestEvent.targetUrl).hostname.replace(
        /[^a-zA-Z0-9_-]+/g,
        '_'
      );
    } catch {
      return 'scraped_media';
    }
  })();

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${hostSlug}_media.zip"`);

  const archive = new ZipArchive({ zlib: { level: 3 } });
  archive.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to assemble media ZIP archive.' });
    } else {
      res.end();
    }
  });
  archive.pipe(res);

  const usedNames = new Set<string>();
  const resolvedBuffers: Array<{ name: string; data: Buffer }> = [];

  await runWithConcurrency(targets, 4, async (asset) => {
    try {
      const { buffer } = await fetchSafeAssetBuffer(asset);
      const ext = path.extname(asset.filename) || `.${asset.format}`;
      const base = path.basename(asset.filename, ext);
      let finalName = asset.filename;
      if (usedNames.has(finalName)) {
        let n = 2;
        while (usedNames.has(`${base}_${n}${ext}`)) n++;
        finalName = `${base}_${n}${ext}`;
      }
      usedNames.add(finalName);
      resolvedBuffers.push({ name: finalName, data: buffer });
    } catch {
      // Skip individual unreachable remote files so batch still succeeds
    }
  });

  for (const entry of resolvedBuffers) {
    archive.append(entry.data, { name: entry.name });
  }

  void archive.finalize();
}
