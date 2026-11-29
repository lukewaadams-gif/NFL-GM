import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => ({
  plugins: [preact(), ...(mode === 'single' ? [viteSingleFile()] : [])],
  base: './',   // relative paths so the site works under /NFL-GM/ on GitHub Pages
  build: { target: 'es2022', chunkSizeWarningLimit: 20000 },
}));
