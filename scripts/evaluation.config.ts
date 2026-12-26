import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  envDir: false,
  resolve: { alias: { '@': resolve('src'), 'onnxruntime-node': 'onnxruntime-web' } },
  test: {
    include: ['tests/e2e/retrieval.eval.ts', 'tests/e2e/vault-intelligence.eval.ts'],
    maxWorkers: 1,
  },
});
