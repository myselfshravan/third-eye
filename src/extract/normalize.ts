import type { ProductImage } from './types.js';

/**
 * URL + image normalization shared by every extractor. Real PDPs return
 * relative URLs, protocol-relative URLs, srcset candidate lists, and the same
 * image at many sizes — all of which must be resolved and deduped before the
 * result is useful for similar-image search.
 */

/** Resolve a possibly-relative/protocol-relative URL against the page URL. */
export function absolutize(src: string | undefined | null, base: string): string | null {
  if (!src) return null;
  const s = src.trim();
  if (!s || s.startsWith('data:')) return null;
  try {
    return new URL(s, base).toString();
  } catch {
    return null;
  }
}

/** Pick the highest-resolution candidate from a `srcset` value. */
export function bestFromSrcset(srcset: string | undefined | null, base: string): string | null {
  if (!srcset) return null;
  let best: { url: string; w: number } | null = null;
  for (const part of srcset.split(',')) {
    const [url, desc] = part.trim().split(/\s+/);
    if (!url) continue;
    // descriptor is like "640w" or "2x"; weight w by its number, x by *1000.
    const m = desc?.match(/^(\d+(?:\.\d+)?)(w|x)$/);
    const w = m ? Number(m[1]) * (m[2] === 'x' ? 1000 : 1) : 1;
    if (!best || w > best.w) best = { url, w };
  }
  return best ? absolutize(best.url, base) : null;
}

/**
 * A dedupe key that collapses the same image served at different sizes/CDN
 * params. We strip the query string and common size tokens from the path.
 */
export function imageKey(url: string): string {
  try {
    const u = new URL(url);
    let path = u.pathname.toLowerCase();
    // Strip width/height tokens: _400x, -800x800, /1080/, @2x, _medium, etc.
    path = path
      .replace(/[_-]\d{2,4}x(\d{2,4})?/g, '')
      .replace(/@\dx/g, '')
      .replace(/[_-](small|medium|large|thumb|thumbnail|grande|compact|master)\b/g, '');
    return `${u.host}${path}`;
  } catch {
    return url;
  }
}

// Hard reject: tokens that are (almost) never a product photo. Kept tight on
// purpose — fuzzy signals (thumb/frame/promo/small) are soft penalties in
// imageScore, not hard drops, so we never discard a site's only image.
const ICON_HINT =
  /(sprite|\blogo\b|favicon|placeholder|\bpixel\b|\bblank\b|loader|spinner|watermark|size[-_]?chart|size[-_]?guide)/i;

/** Heuristic: is this URL plausibly a product photo (not a logo/icon/tracker)? */
export function looksLikeProductImage(url: string): boolean {
  if (!url || url.startsWith('data:')) return false;
  if (ICON_HINT.test(url)) return false;
  if (/\.svg(\?|$)/i.test(url)) return false; // product photos are raster
  return true;
}

/**
 * Best-effort width/height parsed from CDN size tokens in the URL — no fetch.
 * Handles Shopify `_800x`/`_800x800`, Myntra `w_1080,h_1440`, and generic `800x800`.
 */
export function parseDimsFromUrl(url: string): { w?: number; h?: number } {
  const s = url.toLowerCase();
  let w: number | undefined;
  let h: number | undefined;
  const wh = s.match(/(?:^|[^\d])(\d{2,4})x(\d{2,4})(?:[^\d]|$)/);
  if (wh) {
    w = Number(wh[1]);
    h = Number(wh[2]);
  }
  const wTok = s.match(/[_,/-]w[_]?(\d{2,4})\b/);
  const hTok = s.match(/[_,/-]h[_]?(\d{2,4})\b/);
  if (wTok) w = Number(wTok[1]);
  if (hTok) h = Number(hTok[1]);
  // Shopify `_800x.jpg` (width only).
  const wOnly = s.match(/_(\d{3,4})x\.(jpe?g|png|webp|gif|avif)/);
  if (wOnly) w = Number(wOnly[1]);
  return { w, h };
}

/** Longest known side (0 if none parseable). */
export function longSide(img: { width?: number; height?: number; url: string }): number {
  const known = Math.max(img.width ?? 0, img.height ?? 0);
  if (known) return known;
  const { w, h } = parseDimsFromUrl(img.url);
  return Math.max(w ?? 0, h ?? 0);
}

/** Dedupe + cap a list of images, preserving first-seen (highest-precedence) order. */
export function dedupeImages(images: ProductImage[], maxImages: number): ProductImage[] {
  const seen = new Set<string>();
  const out: ProductImage[] = [];
  for (const img of images) {
    if (!looksLikeProductImage(img.url)) continue;
    const key = imageKey(img.url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(img);
    if (out.length >= maxImages) break;
  }
  return out;
}
