// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// The page is pre-built as static HTML; only /api/scores runs as a Cloudflare Worker.
export default defineConfig({
  output: 'static',
  session: false, // no logins, so no session storage needed
  adapter: cloudflare({ imageService: 'passthrough' }),
  // Build the page's code so older iPhones (Safari 13+) can run it too.
  // (Astro hard-codes the newest JavaScript for page code; this small plugin overrides that.)
  vite: {
    plugins: [{ name: 'older-iphones', configEnvironment: (name) => (name == 'client' ? { build: { target: 'safari13' } } : undefined) }],
  },
});
