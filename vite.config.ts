import { defineConfig } from 'vite';
import { appVersion } from './scripts/app-version.mjs';

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(appVersion(import.meta.dirname)) },
});
