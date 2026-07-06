/**
 * The shared URL often pins a specific variant (color) — match its image, not
 * the first gallery photo, so similarity search runs on what the user saw.
 */

const COLOR_PARAMS = ['color', 'colour', 'variant', 'option', 'v'];

/** A color-ish word from the URL query/path, lowercased, or null. */
export function parseVariantWord(url: string): string | null {
  try {
    const u = new URL(url);
    for (const p of COLOR_PARAMS) {
      const v = u.searchParams.get(p);
      // Skip pure numeric ids (e.g. Shopify ?variant=4196…) — not matchable to a filename.
      if (v && !/^\d+$/.test(v)) return decodeURIComponent(v).toLowerCase();
    }
    // Trailing path token like /products/shirt-blue or /…/blue.
    const seg = u.pathname.split('/').filter(Boolean).pop();
    const tail = seg?.match(/[-_]([a-z]{3,})$/i)?.[1];
    return tail ? tail.toLowerCase() : null;
  } catch {
    return null;
  }
}
