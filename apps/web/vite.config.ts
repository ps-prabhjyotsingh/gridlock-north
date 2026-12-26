import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import en from './src/i18n/en.json' with { type: 'json' };

export function translatedTitle(html: string): string {
  const title = en['app.title'].replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return html.replace('<title></title>', `<title>${title}</title>`);
}

export default defineConfig({
  build: { manifest: true },
  plugins: [react(), { name: 'translated-title', transformIndexHtml: translatedTitle }],
});
