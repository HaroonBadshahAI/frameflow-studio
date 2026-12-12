import type {
  ScrapedMediaAsset,
  ScrapedMediaFormat,
  ScrapedMediaType,
} from '../types/extraction.ts';

const ALLOWED_IMAGE_FORMATS = new Set<ScrapedMediaFormat>([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'svg',
]);

const ALLOWED_VIDEO_FORMATS = new Set<ScrapedMediaFormat>(['mp4', 'webm', 'mov']);

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

export function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    const n = Number.parseInt(part, 10);
    if (n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

function isValidIpv6Syntax(ip: string): boolean {
  if (!ip.includes(':') || ip.length > 45) return false;
  if (ip.includes(':::')) return false;
  const halves = ip.split('::');
  if (halves.length > 2) return false;

  const validateGroups = (part: string, allowTrailingIpv4: boolean): number | null => {
    if (!part) return 0;
    const segments = part.split(':');
    let count = 0;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!seg) return null;
      if (allowTrailingIpv4 && i === segments.length - 1 && seg.includes('.')) {
        if (parseIpv4ToInt(seg) === null) return null;
        count += 2;
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(seg)) return null;
        count += 1;
      }
    }
    return count;
  };

  if (halves.length === 1) {
    const count = validateGroups(halves[0], true);
    return count === 8;
  }

  const leftCount = validateGroups(halves[0], false);
  const rightCount = validateGroups(halves[1], true);
  if (leftCount === null || rightCount === null) return false;
  return leftCount + rightCount < 8;
}

export function detectIpVersion(ip: string): 0 | 4 | 6 {
  if (parseIpv4ToInt(ip) !== null) return 4;
  if (isValidIpv6Syntax(ip)) return 6;
  return 0;
}

export function isPrivateOrReservedIpv4(ip: string): boolean {
  const num = parseIpv4ToInt(ip);
  if (num === null) return true;
  const first = (num >>> 24) & 0xff;
  const second = (num >>> 16) & 0xff;

  if (first === 0) return true; // 0.0.0.0/8 "This network"
  if (first === 10) return true; // 10.0.0.0/8 Private
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 CGNAT
  if (first === 127) return true; // 127.0.0.0/8 Loopback
  if (first === 169 && second === 254) return true; // 169.254.0.0/16 Link-local / IMDS
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12 Private
  if (first === 192 && second === 0 && ((num >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
  if (first === 192 && second === 0 && ((num >>> 8) & 0xff) === 2) return true; // TEST-NET-1
  if (first === 192 && second === 168) return true; // 192.168.0.0/16 Private
  if (first === 198 && (second === 18 || second === 19)) return true; // 198.18.0.0/15 Benchmark
  if (first === 198 && second === 51 && ((num >>> 8) & 0xff) === 100) return true; // TEST-NET-2
  if (first === 203 && second === 0 && ((num >>> 8) & 0xff) === 113) return true; // TEST-NET-3
  if (first >= 224) return true; // Multicast & Reserved (224.0.0.0+)
  return false;
}

export function isPublicIpAddress(ip: string): boolean {
  const trimmed = ip.trim().replace(/^\[|\]$/g, '');
  const zoneIdx = trimmed.indexOf('%');
  const clean = zoneIdx >= 0 ? trimmed.slice(0, zoneIdx) : trimmed;

  const ipType = detectIpVersion(clean);
  if (ipType === 4) {
    return !isPrivateOrReservedIpv4(clean);
  }
  if (ipType === 6) {
    const lower = clean.toLowerCase();
    if (lower === '::' || lower === '::1') return false;
    // IPv4-mapped ::ffff:a.b.c.d or hex ::ffff:7f00:0001
    if (lower.startsWith('::ffff:')) {
      const tail = lower.slice('::ffff:'.length);
      if (detectIpVersion(tail) === 4) {
        return !isPrivateOrReservedIpv4(tail);
      }
      const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexMatch) {
        const hi = Number.parseInt(hexMatch[1], 16);
        const lo = Number.parseInt(hexMatch[2], 16);
        const mappedV4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return !isPrivateOrReservedIpv4(mappedV4);
      }
      return false;
    }
    // fc00::/7 Unique local address
    if (lower.startsWith('fc') || lower.startsWith('fd')) return false;
    // fe80::/10 Link-local
    if (/^fe[89ab][0-9a-f]?:/i.test(lower)) return false;
    // ff00::/8 Multicast
    if (lower.startsWith('ff')) return false;
    // 64:ff9b::/96 NAT64 / local
    if (lower.startsWith('64:ff9b:')) return false;
    // ::/96 IPv4-compatible / reserved
    if (lower.startsWith('::') && lower !== '::') {
      const rest = lower.slice(2);
      if (detectIpVersion(rest) === 4) {
        return !isPrivateOrReservedIpv4(rest);
      }
    }
    return true;
  }
  return false;
}

export function validatePublicHttpUrl(
  rawUrl: string
): { valid: true; url: URL } | { valid: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Please enter a website URL starting with https:// or http://.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Enter a valid public website URL (e.g. https://example.com).' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only public HTTP and HTTPS webpage URLs are allowed.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'URLs containing embedded credentials are not supported.' };
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return { valid: false, error: 'Only standard HTTP/HTTPS web ports (80/443) are supported.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return { valid: false, error: 'Local, internal, and metadata hostnames cannot be scraped.' };
  }

  const bareHost = host.replace(/^\[|\]$/g, '');
  if (detectIpVersion(bareHost) !== 0 && !isPublicIpAddress(bareHost)) {
    return { valid: false, error: 'Private, loopback, and reserved IP ranges are blocked.' };
  }

  return { valid: true, url: parsed };
}

export interface RobotsRule {
  allow: boolean;
  pattern: string;
}

export function parseRobotsTxt(raw: string, userAgentName = 'sceneextractor'): RobotsRule[] {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const groups: Array<{ agents: string[]; rules: RobotsRule[] }> = [];
  let currentAgents: string[] = [];
  let currentRules: RobotsRule[] = [];
  let sawRuleInGroup = false;

  const flushGroup = () => {
    if (currentAgents.length > 0 && currentRules.length > 0) {
      groups.push({ agents: currentAgents, rules: currentRules });
    }
    currentAgents = [];
    currentRules = [];
    sawRuleInGroup = false;
  };

  for (const rawLine of lines) {
    const hashIdx = rawLine.indexOf('#');
    const cleaned = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!cleaned) continue;

    const colonIdx = cleaned.indexOf(':');
    if (colonIdx === -1) continue;
    const key = cleaned.slice(0, colonIdx).trim().toLowerCase();
    const val = cleaned.slice(colonIdx + 1).trim();

    if (key === 'user-agent') {
      if (sawRuleInGroup) {
        flushGroup();
      }
      if (val) currentAgents.push(val.toLowerCase());
    } else if (key === 'disallow' || key === 'allow') {
      sawRuleInGroup = true;
      if (currentAgents.length === 0) continue;
      if (key === 'disallow' && val === '') {
        currentRules.push({ allow: true, pattern: '/' });
      } else if (val) {
        currentRules.push({ allow: key === 'allow', pattern: val });
      }
    }
  }
  flushGroup();

  const lowerBot = userAgentName.toLowerCase();
  const specific = groups.filter((g) => g.agents.some((a) => lowerBot.includes(a) && a !== '*'));
  if (specific.length > 0) {
    return specific.flatMap((g) => g.rules);
  }
  return groups.filter((g) => g.agents.includes('*')).flatMap((g) => g.rules);
}

function robotsPatternMatches(pattern: string, pathWithQuery: string): boolean {
  const anchorEnd = pattern.endsWith('$');
  const rawPat = anchorEnd ? pattern.slice(0, -1) : pattern;
  const escaped = rawPat
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  const regex = new RegExp(`^${escaped}${anchorEnd ? '$' : ''}`);
  return regex.test(pathWithQuery);
}

export function isPathAllowedByRobots(rules: RobotsRule[], pathWithQuery: string): boolean {
  if (rules.length === 0) return true;
  let bestRule: RobotsRule | null = null;
  let bestLen = -1;
  for (const rule of rules) {
    if (robotsPatternMatches(rule.pattern, pathWithQuery)) {
      const len = rule.pattern.length;
      if (len > bestLen || (len === bestLen && rule.allow)) {
        bestLen = len;
        bestRule = rule;
      }
    }
  }
  return bestRule ? bestRule.allow : true;
}

export function inferMediaTypeAndFormat(
  rawUrl: string,
  mimeType?: string
): { mediaType: ScrapedMediaType; format: ScrapedMediaFormat } | null {
  const mime = (mimeType ?? '').split(';')[0].trim().toLowerCase();

  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return { mediaType: 'image', format: 'jpg' };
  }
  if (mime === 'image/png') return { mediaType: 'image', format: 'png' };
  if (mime === 'image/webp') return { mediaType: 'image', format: 'webp' };
  if (mime === 'image/gif') return { mediaType: 'image', format: 'gif' };
  if (mime === 'image/svg+xml') return { mediaType: 'image', format: 'svg' };
  if (mime === 'video/mp4') return { mediaType: 'video', format: 'mp4' };
  if (mime === 'video/webm') return { mediaType: 'video', format: 'webm' };
  if (mime === 'video/quicktime') return { mediaType: 'video', format: 'mov' };

  let pathname = '';
  try {
    pathname = new URL(rawUrl).pathname.toLowerCase();
  } catch {
    pathname = rawUrl.split(/[?#]/)[0].toLowerCase();
  }

  const extMatch = pathname.match(/\.([a-z0-9]{2,5})$/);
  const ext = extMatch ? extMatch[1] : '';
  if (ext === 'jpg' || ext === 'jpeg') {
    return { mediaType: 'image', format: ext as ScrapedMediaFormat };
  }
  if (ALLOWED_IMAGE_FORMATS.has(ext as ScrapedMediaFormat)) {
    return { mediaType: 'image', format: ext as ScrapedMediaFormat };
  }
  if (ALLOWED_VIDEO_FORMATS.has(ext as ScrapedMediaFormat)) {
    return { mediaType: 'video', format: ext as ScrapedMediaFormat };
  }

  return null;
}

export function canonicalizeAssetUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = '';
    return u.toString();
  } catch {
    return rawUrl.trim();
  }
}

export function deduplicateScrapedAssets(
  assets: ScrapedMediaAsset[]
): ScrapedMediaAsset[] {
  const seen = new Set<string>();
  const unique: ScrapedMediaAsset[] = [];
  for (const item of assets) {
    const key = canonicalizeAssetUrl(item.url);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

export function filterScrapedAssets(
  assets: ScrapedMediaAsset[],
  filters: {
    mediaType?: 'all' | ScrapedMediaType;
    format?: 'all' | ScrapedMediaFormat;
    query?: string;
  }
): ScrapedMediaAsset[] {
  const q = (filters.query ?? '').trim().toLowerCase();
  return assets.filter((item) => {
    if (filters.mediaType && filters.mediaType !== 'all' && item.mediaType !== filters.mediaType) {
      return false;
    }
    if (filters.format && filters.format !== 'all') {
      if (filters.format === 'jpg' || filters.format === 'jpeg') {
        if (item.format !== 'jpg' && item.format !== 'jpeg') return false;
      } else if (item.format !== filters.format) {
        return false;
      }
    }
    if (q) {
      const hay = `${item.filename} ${item.alt ?? ''} ${item.url}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
