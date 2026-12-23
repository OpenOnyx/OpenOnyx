import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import { compactDocumentRuntime, compactDocumentStyles } from './scripts/build/compact-document-styles';
import { desktopManualChunks, startupBundleAudit } from './scripts/build/desktop-chunks';

export default defineConfig({
  plugins: [compactDocumentRuntime(__dirname), react(), tailwindcss(), startupBundleAudit()],
  base: './',
  css: {
    postcss: { plugins: [compactDocumentStyles(__dirname)] },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      // @xenova/transformers imports onnxruntime-node in Electron's renderer (Node-like env).
      // Redirect to onnxruntime-web (WASM) which works correctly in the browser context.
      'onnxruntime-node': 'onnxruntime-web',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        // Keep each vendor's runtime dependencies with it (for example React's
        // CommonJS scheduler); separating them into the entry creates cycles.
        onlyExplicitManualChunks: false,
        manualChunks: desktopManualChunks,
      },
    },
  },
  optimizeDeps: {
    include: ['d3-force', 'd3', 'mermaid', 'react-colorful'],
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      // Tauri watches its own Rust sources and may lock native build artifacts on Windows.
      ignored: ['**/src-tauri/**', '**/.tauri-dist/**'],
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/real-plugin-bundles.test.ts"],
    environment: "node",
  },
});
