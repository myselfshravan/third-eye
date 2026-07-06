import '../core/http.js'; // installs the shared keep-alive fetch dispatcher
import { config } from '../core/config.js';
import { logger } from '../core/logger.js';
import { absolutize } from '../extract/normalize.js';
import { readSignalsFromHtml, parseSignals } from '../extract/structured.js';
import { scoreCandidates } from '../extract/imageScore.js';
import { parseVariantWord } from '../extract/variant.js';
import { looksBlockedHtml } from '../capture/block.js';
import { getBrowserPool } from '../capture/browserPool.js';
import { buildContextOptions } from '../capture/capture.js';
import type { CaptureOptions } from '../core/schema.js';
import type { ProductData } from '../extract/types.js';

type Confidence = ProductData['imageConfidence'];

const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export type OgSource = 'cache' | 'fetch' | 'browser';

/**
 * Parse the `og:image` URL out of raw HTML. Pure + unit-tested. Handles any
 * meta attribute order, `property=` and `name=`, and prefers `og:image:secure_url`.
 */
// Hoisted to module scope: parseOgImage runs once per streamed chunk, so
// re-compiling these per call was pure waste on the hot path.
const META_TAG_RE = /<meta\b[^>]*>/gi;
const OG_ATTR_RE: Record<'property' | 'name' | 'content', RegExp> = {
  property: /\bproperty\s*=\s*("([^"]*)"|'([^']*)'|([^\s">]+))/i,
  name: /\bname\s*=\s*("([^"]*)"|'([^']*)'|([^\s">]+))/i,
  content: /\bcontent\s*=\s*("([^"]*)"|'([^']*)'|([^\s">]+))/i,
};
const ogAttr = (tag: string, name: 'property' | 'name' | 'content'): string | null => {
  const m = tag.match(OG_ATTR_RE[name]);
  return m ? (m[2] ?? m[3] ?? m[4] ?? null) : null;
};
const ogDecode = (s: string) =>
  s
    .replace(/&amp;/gi, '&')
    .replace(/&#0*38;/g, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*47;|&#x2f;/gi, '/');

export function parseOgImage(html: string, baseUrl: string): string | null {
  const metas = html.match(META_TAG_RE);
  if (!metas) return null;

  const attr = ogAttr;
  const decode = ogDecode;

  let secure: string | null = null;
  let plain: string | null = null;
  for (const tag of metas) {
    const key = (attr(tag, 'property') ?? attr(tag, 'name') ?? '').toLowerCase();
    if (!key.startsWith('og:image')) continue;
    const content = attr(tag, 'content');
    if (!content) continue;
    if (key === 'og:image:secure_url') secure ??= decode(content);
    else if (key === 'og:image' || key === 'og:image:url') plain ??= decode(content);
  }
  const chosen = secure ?? plain;
  return chosen ? absolutize(chosen, baseUrl) : null;
}

/**
 * Fast path: plain HTTP fetch, streamed and capped at </head> or the byte limit.
 * We read the head (not just the first og:image) so the picker also sees JSON-LD
 * / microdata and can choose the real product image over a promo/logo og:image.
 */
async function fetchHtml(url: string): Promise<{ html: string; finalUrl: string; blocked: boolean }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), config.og.fetchTimeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ac.signal,
      headers: {
        'user-agent': CHROME_UA,
        accept: 'text/html,application/xhtml+xml,*/*',
        'accept-encoding': 'gzip, deflate, br',
      },
    });
    const finalUrl = res.url || url;

    if (!res.body) {
      const text = await res.text().catch(() => '');
      return { html: text, finalUrl, blocked: looksBlockedHtml(text, res.status) };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let html = '';
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        html += decoder.decode(value, { stream: true });
        if (/<\/head>/i.test(html) || bytes >= config.og.maxBytes) break;
      }
    } finally {
      ac.abort(); // stop downloading the remainder
    }

    return { html, finalUrl, blocked: looksBlockedHtml(html, res.status) };
  } catch (err) {
    logger.debug({ err: String(err), url }, 'og fast fetch failed');
    return { html: '', finalUrl: url, blocked: true }; // network/timeout → let the browser try
  } finally {
    clearTimeout(timer);
  }
}

/** Fallback: lean browser read (no readiness oracle) for blocked / no-og sites. */
async function browserOgImage(url: string): Promise<string | null> {
  return getBrowserPool().withContext(
    buildContextOptions({ url } as CaptureOptions),
    async (context) => {
      const page = await context.newPage();
      await page
        .goto(url, { waitUntil: 'domcontentloaded', timeout: config.browser.navTimeoutMs })
        .catch(() => {});
      const finalUrl = page.url();
      const content = await page
        .evaluate(() => {
          const pick = (sel: string) =>
            document.querySelector(sel)?.getAttribute('content') ?? null;
          return (
            pick('meta[property="og:image:secure_url"]') ||
            pick('meta[property="og:image"]') ||
            pick('meta[name="og:image"]') ||
            null
          );
        })
        .catch(() => null);
      return content ? absolutize(content, finalUrl) : null;
    },
  );
}

// ── TTL + LRU cache (key-agnostic: og:image depends only on the URL) ──────────
interface Entry {
  image: string | null;
  confidence: Confidence;
  expires: number;
}
const cache = new Map<string, Entry>();

function normalizeKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.toString();
  } catch {
    return url;
  }
}
function cacheGet(key: string): Entry | undefined {
  const e = cache.get(key);
  if (!e) return undefined;
  if (Date.now() > e.expires) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key); // re-insert to mark as most-recently-used
  cache.set(key, e);
  return e;
}
function cacheSet(key: string, image: string | null, confidence: Confidence): void {
  const ttl = (image ? config.og.cacheTtlSeconds : config.og.negativeTtlSeconds) * 1000;
  cache.set(key, { image, confidence, expires: Date.now() + ttl });
  while (cache.size > config.og.cacheMax) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * Orchestrator: cache → fast HTTP → (on miss/blocked) browser fallback.
 * Returns the og:image URL (or null) and which tier produced it.
 */
export async function getOgImage(
  url: string,
): Promise<{ image: string | null; source: OgSource; imageConfidence: Confidence }> {
  const key = normalizeKey(url);
  const cached = cacheGet(key);
  if (cached) return { image: cached.image, source: 'cache', imageConfidence: cached.confidence };

  const fetched = await fetchHtml(url);
  if (fetched.html) {
    const structured = parseSignals(readSignalsFromHtml(fetched.html), fetched.finalUrl);
    const scored = scoreCandidates(structured.images, {
      variantWord: parseVariantWord(url),
      maxImages: 1,
    });
    if (scored.primaryImage) {
      cacheSet(key, scored.primaryImage, scored.imageConfidence);
      return { image: scored.primaryImage, source: 'fetch', imageConfidence: scored.imageConfidence };
    }
  }

  if (fetched.blocked && config.og.browserFallback) {
    const image = await browserOgImage(url).catch(() => null);
    const conf: Confidence = image ? 'medium' : 'low';
    cacheSet(key, image, conf);
    return { image, source: 'browser', imageConfidence: conf };
  }

  cacheSet(key, null, 'low');
  return { image: null, source: 'fetch', imageConfidence: 'low' };
}
