import type { ImageSource, ProductImage, ProductData } from './types.js';
import { imageKey, longSide, looksLikeProductImage } from './normalize.js';

/**
 * Pick the correct primary product image from candidates gathered across all
 * sources, and report how much to trust it. Source is a weak prior, not a hard
 * order: a validated og image beats a promo/size-chart JSON-LD image. The caller
 * skips similarity search on `low` confidence rather than match a logo/banner.
 */

type Confidence = ProductData['imageConfidence'];

const STRUCTURED: ReadonlySet<ImageSource> = new Set(['shopify', 'jsonld', 'nextflight']);
const SOURCE_PRIOR: Record<ImageSource, number> = {
  shopify: 100,
  nextflight: 95,
  jsonld: 90,
  og: 72,
  microdata: 62,
  dom: 45,
};

const NEGATIVE_HINT = /(thumb|swatch|\bframe\b|promo|\bhero\b|\bbanner\b|badge|\bmini\b|[_-]sm[_.])/i;
const POSITIVE_HINT = /(product|zoom|large|media|original|master|pdp)/i;

function fileTypeMult(url: string): number {
  const ext = url.toLowerCase().match(/\.(jpe?g|png|webp|gif|avif)(?:\?|$)/)?.[1];
  if (ext === 'png') return 0.6; // logos/promos skew png
  if (ext === 'gif') return 0.5;
  if (!ext) return 0.9;
  return 1.0; // jpg/webp/avif
}

function dimMult(l: number): number {
  if (l >= 800) return 1.25;
  if (l >= 400) return 1.05;
  if (l >= 220) return 0.75;
  if (l > 0) return 0.4; // parseable and small → likely a thumb/icon
  return 0.9; // unknown
}

function scoreOne(img: ProductImage, variantWord: string | null): number {
  const url = img.url;
  let s = SOURCE_PRIOR[img.source] * fileTypeMult(url) * dimMult(longSide(img));
  if (POSITIVE_HINT.test(url)) s *= 1.15;
  if (NEGATIVE_HINT.test(url)) s *= 0.5;
  if (variantWord) {
    const hay = `${img.alt ?? ''} ${url}`.toLowerCase();
    if (hay.includes(variantWord)) s *= 1.6;
  }
  return s;
}

function trust(primary: ProductImage | undefined, isPlp: boolean): Confidence {
  if (!primary || isPlp) return 'low';
  const l = longSide(primary);
  const small = l > 0 && l < 220;
  const penalized = NEGATIVE_HINT.test(primary.url);
  const structured = STRUCTURED.has(primary.source);
  if (structured && !small && !penalized) return 'high';
  if (!small && (structured || primary.source === 'og' || primary.source === 'microdata')) return 'medium';
  return 'low';
}

export interface ScoreContext {
  variantWord?: string | null;
  isPlp?: boolean;
  maxImages: number;
}

/** Validate → score → dedupe → rank candidates into a ranked list + trust gate. */
export function scoreCandidates(
  candidates: ProductImage[],
  ctx: ScoreContext,
): { images: ProductImage[]; primaryImage?: string; imageConfidence: Confidence } {
  const variantWord = ctx.variantWord?.toLowerCase().trim() || null;

  // Keep the highest-scoring candidate per dedupe key.
  const best = new Map<string, ProductImage>();
  for (const c of candidates) {
    if (!looksLikeProductImage(c.url)) continue;
    const scored = { ...c, score: scoreOne(c, variantWord) };
    const key = imageKey(c.url);
    const prev = best.get(key);
    if (!prev || (scored.score ?? 0) > (prev.score ?? 0)) best.set(key, scored);
  }

  const images = [...best.values()]
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, ctx.maxImages);

  const primary = images[0];
  return {
    images,
    primaryImage: primary?.url,
    imageConfidence: trust(primary, ctx.isPlp ?? false),
  };
}
