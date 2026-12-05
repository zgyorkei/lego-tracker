import { defineConfig } from 'vitest/config';

// The service's scraper with a real browser on fixture pages (service/*.browser.ts).
// Not part of `npm test`: CI has no Edge and installs no browser.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['service/**/*.browser.ts'],
    fileParallelism: false,
  },
});
