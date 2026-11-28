import { defineConfig } from 'vitest/config';

/**
 * The photo-restore workflow test runs the workflow's own script, with stand-in
 * tools, many times over, and spends its time starting processes. Under the
 * full board's load its slowest cases take nearly 3 s here, and the GitHub
 * runner runs this kind of test about twice as slowly, so vitest's 5 s default
 * was reached there now and then. offer-service's twin of that test already
 * runs under these limits; the fast unit suites finish in ms either way.
 */
export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
