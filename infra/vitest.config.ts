// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // CDK synth takes seconds, and longer on shared CI runners (Windows especially).
    testTimeout: 30_000,
  },
});
