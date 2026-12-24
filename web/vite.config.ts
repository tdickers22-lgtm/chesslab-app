import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5177,
    proxy: {
      '/pdfjs': 'http://localhost:4777',
      '/offline': 'http://localhost:4777',
      '/api': 'http://localhost:4777',
      '/ws': { target: 'ws://localhost:4777', ws: true },
    },
  },
  build: { outDir: 'dist', emptyOutDir: false },
});
