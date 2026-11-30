// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// The page is pre-built as static HTML; only /api/scores runs as a Cloudflare Worker.
export default defineConfig({
  output: 'static',
  session: false, // no logins, so no session storage needed
  adapter: cloudflare({ imageService: 'passthrough' }),
});
