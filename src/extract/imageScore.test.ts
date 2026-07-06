import { describe, it, expect } from 'vitest';
import { scoreCandidates } from './imageScore.js';
import { parseDimsFromUrl, longSide } from './normalize.js';
import { parseVariantWord } from './variant.js';
import { looksLikePdp } from './plp.js';
import type { ProductImage } from './types.js';

const img = (url: string, source: ProductImage['source'], extra: Partial<ProductImage> = {}): ProductImage => ({
  url,
  source,
  ...extra,
});

describe('scoreCandidates — primary selection', () => {
  it('prefers a real product image over a promo JSON-LD frame (thehouseofrare case)', () => {
    const r = scoreCandidates(
      [
        img('https://thehouseofrare.com/cdn/shop/files/Frame_41821_250x.png', 'jsonld'),
        img('https://thehouseofrare.com/cdn/shop/files/RR269622_8_hm_grande.webp', 'og'),
      ],
      { maxImages: 5 },
    );
    expect(r.primaryImage).toContain('RR269622_8_hm_grande.webp');
    expect(r.imageConfidence).toBe('medium'); // og-sourced product image
  });

  it('ranks a validated Shopify product image highest and marks it high', () => {
    const r = scoreCandidates(
      [
        img('https://shop.com/cdn/shop/files/tee_1200x1200.jpg', 'shopify'),
        img('https://shop.com/og-share.png', 'og'),
      ],
      { maxImages: 5 },
    );
    expect(r.primaryImage).toContain('tee_1200x1200.jpg');
    expect(r.imageConfidence).toBe('high');
  });

  it('drops logos entirely; a logo-only page is low confidence with no image', () => {
    const r = scoreCandidates([img('https://shop.com/assets/logo.svg', 'og')], { maxImages: 5 });
    expect(r.primaryImage).toBeUndefined();
    expect(r.imageConfidence).toBe('low');
  });

  it('a tiny structured image is not trusted as high', () => {
    const r = scoreCandidates([img('https://shop.com/p/thumb_80x80.jpg', 'jsonld')], { maxImages: 5 });
    expect(r.imageConfidence).not.toBe('high');
  });

  it('a DOM-heuristic-only image is low confidence (skip similarity)', () => {
    const r = scoreCandidates([img('https://shop.com/media/photo_900x900.jpg', 'dom')], { maxImages: 5 });
    expect(r.primaryImage).toContain('photo_900x900.jpg');
    expect(r.imageConfidence).toBe('low');
  });

  it('boosts the image matching the URL variant', () => {
    const r = scoreCandidates(
      [
        img('https://shop.com/cdn/shop/files/shirt-red_1000x.jpg', 'jsonld', { alt: 'Red shirt' }),
        img('https://shop.com/cdn/shop/files/shirt-blue_1000x.jpg', 'jsonld', { alt: 'Blue shirt' }),
      ],
      { maxImages: 5, variantWord: 'blue' },
    );
    expect(r.primaryImage).toContain('shirt-blue');
  });

  it('PLP flag forces low confidence even with a decent image', () => {
    const r = scoreCandidates([img('https://shop.com/media/hero_1600x600.jpg', 'og')], {
      maxImages: 5,
      isPlp: true,
    });
    expect(r.imageConfidence).toBe('low');
  });
});

describe('parseDimsFromUrl / longSide', () => {
  it('parses WxH, w_/h_ tokens, and shopify _NNNx', () => {
    expect(parseDimsFromUrl('https://c.com/a_800x800.jpg')).toEqual({ w: 800, h: 800 });
    expect(parseDimsFromUrl('https://c.com/h_1440,w_1080/x.jpg')).toEqual({ w: 1080, h: 1440 });
    expect(parseDimsFromUrl('https://c.com/files/tee_1200x.jpg').w).toBe(1200);
  });
  it('longSide falls back to explicit dims', () => {
    expect(longSide({ url: 'https://c.com/x.jpg', width: 300, height: 450 })).toBe(450);
    expect(longSide({ url: 'https://c.com/x_640x640.jpg' })).toBe(640);
  });
});

describe('parseVariantWord', () => {
  it('reads color params and path tokens, ignores numeric ids', () => {
    expect(parseVariantWord('https://s.com/p/shirt?color=Blue')).toBe('blue');
    expect(parseVariantWord('https://s.com/products/shirt?variant=41963822547033')).toBeNull();
    expect(parseVariantWord('https://s.com/products/shirt-green')).toBe('green');
  });
});

describe('looksLikePdp', () => {
  it('detects PDP-shaped URLs and rejects listings', () => {
    expect(looksLikePdp('https://s.com/products/tee')).toBe(true);
    expect(looksLikePdp('https://www.zara.com/in/en/slim-fit-shirt-p04408147.html')).toBe(true);
    expect(looksLikePdp('https://www.myntra.com/23083552')).toBe(true);
    expect(looksLikePdp('https://s.com/collections/shirts')).toBe(false);
  });
});
