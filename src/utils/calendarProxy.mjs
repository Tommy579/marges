import dns from 'node:dns/promises';
import net from 'node:net';

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024; // 5 MiB
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateIPv6(rawIp) {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (net.isIP(mapped) === 4) return isPrivateIPv4(mapped);
    // Hex-encoded IPv4-mapped IPv6 like ::ffff:7f00:1
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      return isPrivateIPv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
    }
    return true;
  }
  if (/^(fc|fd)/i.test(ip)) return true; // fc00::/7 ULA
  if (/^fe[89ab]/i.test(ip)) return true; // fe80::/10 link-local
  if (/^ff/i.test(ip)) return true; // multicast
  return false;
}

export function isPrivateOrReservedIp(ip) {
  const cleaned = String(ip || '').replace(/^\[|\]$/g, '');
  const kind = net.isIP(cleaned);
  if (kind === 4) return isPrivateIPv4(cleaned);
  if (kind === 6) return isPrivateIPv6(cleaned);
  return true;
}

async function defaultResolveHost(hostname) {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
}

/**
 * Validates that a target calendar URL is public http(s) and does not resolve to
 * loopback, RFC1918, link-local, metadata, or private IPv6 ranges.
 */
export async function validateCalendarProxyTarget(rawTarget, opts = {}) {
  const resolveHost = opts.resolveHost || defaultResolveHost;
  if (typeof rawTarget !== 'string' || !rawTarget.trim()) {
    return { ok: false, status: 400, error: 'Missing url parameter' };
  }

  let parsed;
  try {
    parsed = new URL(rawTarget.trim());
  } catch {
    return { ok: false, status: 400, error: 'Invalid URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, status: 403, error: 'Only http(s) URLs are allowed' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, status: 403, error: 'Credentials in URL are not allowed' };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, status: 403, error: 'Target host is not allowed' };
  }

  const unbracketed = host.replace(/^\[|\]$/g, '');
  if (net.isIP(unbracketed)) {
    if (isPrivateOrReservedIp(unbracketed)) {
      return { ok: false, status: 403, error: 'Private or reserved IP targets are blocked' };
    }
    return { ok: true, url: parsed };
  }

  try {
    const ips = await resolveHost(host);
    if (!Array.isArray(ips) || ips.length === 0) {
      return { ok: false, status: 502, error: 'Unable to resolve target host' };
    }
    if (ips.some((ip) => isPrivateOrReservedIp(ip))) {
      return { ok: false, status: 403, error: 'Target resolves to a private or reserved IP' };
    }
  } catch {
    return { ok: false, status: 502, error: 'Unable to resolve target host' };
  }

  return { ok: true, url: parsed };
}

/**
 * Fetches a calendar URL safely with SSRF checks on initial target and redirects,
 * timeout enforcement, and response size limit.
 */
export async function proxyCalendarRequest(rawTarget, opts = {}) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const resolveHost = opts.resolveHost || defaultResolveHost;

  let currentTarget = rawTarget;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validation = await validateCalendarProxyTarget(currentTarget, { resolveHost });
    if (!validation.ok) {
      return {
        status: validation.status,
        contentType: 'text/plain; charset=utf-8',
        body: validation.error,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(validation.url.href, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'MargesCalendarProxy/1.0',
          Accept: 'text/calendar, application/rss+xml, application/xml, text/xml, text/plain, */*',
        },
      });
    } catch {
      return {
        status: 502,
        contentType: 'text/plain; charset=utf-8',
        body: 'Upstream calendar server unreachable',
      };
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return { status: 502, contentType: 'text/plain; charset=utf-8', body: 'Invalid upstream redirect' };
      }
      if (hop === MAX_REDIRECTS) {
        return { status: 502, contentType: 'text/plain; charset=utf-8', body: 'Too many redirects' };
      }
      try {
        currentTarget = new URL(location, validation.url).href;
      } catch {
        return { status: 502, contentType: 'text/plain; charset=utf-8', body: 'Invalid redirect URL' };
      }
      continue;
    }

    const declaredLen = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      return { status: 413, contentType: 'text/plain; charset=utf-8', body: 'Calendar payload too large' };
    }

    let text = '';
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            return { status: 413, contentType: 'text/plain; charset=utf-8', body: 'Calendar payload too large' };
          }
          chunks.push(value);
        }
      } catch {
        return { status: 502, contentType: 'text/plain; charset=utf-8', body: 'Failed to read upstream response' };
      }
      text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf-8');
    } else {
      text = await response.text();
      if (Buffer.byteLength(text, 'utf-8') > maxBytes) {
        return { status: 413, contentType: 'text/plain; charset=utf-8', body: 'Calendar payload too large' };
      }
    }

    return {
      status: response.status,
      contentType: response.headers.get('content-type') || 'text/plain; charset=utf-8',
      body: text,
    };
  }

  return { status: 502, contentType: 'text/plain; charset=utf-8', body: 'Upstream fetch failed' };
}
