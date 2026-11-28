import { defineConfig } from 'vitest/config';

/**
 * The photo-restore workflow test runs the workflow's own script, with stand-in
 * tools, many times over, and spends its time starting processes. On GitHub's
 * runner its slowest cases took 4.6 s, against vitest's 5 s default. These are
 * the limits offer-service already gives its twin of that test; the fast unit
 * suites finish in ms either way.
 */
export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
