# Launch post — third-eye

## X / Twitter

I built the screenshot API that commercial ones can't be. 👁️

**third-eye** — open-source page intelligence:
→ screenshots *any* site, even bot-protected ones (Patchright stealth Chromium)
→ pulls the actual product images + title / brand / price / sizes from a URL
→ renders Flutter / WebGL / canvas apps that come back blank everywhere else
→ sub-second HTTP fast path, stealth browser only when it has to

Free. Self-hosted. One Docker image. MIT.

Commercial APIs charge $9–$79/mo and still get 403'd. This doesn't.

github.com/myselfshravan/third-eye

## LinkedIn

**I replaced a $79/month screenshot API with one Docker image — and it does more.**

Every screenshot API I tried had the same three problems: it costs money per shot,
it throttles you, and modern bot protection blocks it anyway.

So I built **third-eye**, an open-source page-intelligence API:

- 🛡️ **Gets past bot detection.** It runs Patchright, a patched Chromium that hides
  the automation tells that get stock Playwright and Puppeteer blocked.
- 🛍️ **Returns data, not just pixels.** Point `/v1/extract` at a product page and
  get the real product images plus title, brand, price and sizes, scored and
  trust-gated so the primary image is the right one.
- ⚡ **Two-tier speed.** A plain-HTTP fast path reads JSON-LD, Shopify JSON and
  Next.js RSC payloads in under a second. The browser only starts when it has to.
- 🧠 **Knows when a page is actually ready.** Network idle, fonts, lazy-load
  scroll, frozen animations and canvas first-frame detection, so Flutter and WebGL
  apps render instead of coming back blank.
- ♻️ **Built for production.** Warm browser pool with crash recovery, sync + async
  webhooks + bulk on Redis/BullMQ, API keys, rate limits, Prometheus metrics.

It feeds similar-image search and catalog ingestion at scale, and it's free.

⭐ github.com/myselfshravan/third-eye

#opensource #typescript #playwright #webscraping #api
