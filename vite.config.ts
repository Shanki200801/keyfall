import { defineConfig } from 'vite';

// GitHub Pages serves the site from /keyfall/; dev server stays at /.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/keyfall/' : '/',
}));
