/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Cross-origin isolation enables SharedArrayBuffer → multi-threaded WASM for the
// on-device AI model (several times faster without WebGPU). 'credentialless'
// still allows CORS fetches (Hugging Face) and data/blob images.
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };

/**
 * SEO: fills %SITE_URL% in index.html (canonical, Open Graph, structured data) from
 * the SITE_URL setting (environment variable or .env file, e.g. SITE_URL=https://example.com),
 * and writes robots.txt and sitemap.xml into the build. Without SITE_URL the absolute-URL
 * tags are left out and the image links stay relative.
 */
function seo(siteUrl: string): Plugin {
  const url = siteUrl.trim().replace(/\/+$/, '');
  return {
    name: 'easy-motion-seo',
    transformIndexHtml(html) {
      const out = url ? html : html.replace(/^\s*<(link|meta)[^>]*data-seo-url[^>]*>\n/gm, '');
      return out.replaceAll('%SITE_URL%', url).replaceAll(' data-seo-url', '');
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\n${url ? `\nSitemap: ${url}/sitemap.xml\n` : ''}` });
      if (url) {
        const today = new Date().toISOString().slice(0, 10);
        this.emitFile({
          type: 'asset',
          fileName: 'sitemap.xml',
          source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${url}/</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`,
        });
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), seo(loadEnv(mode, process.cwd(), '').SITE_URL ?? '')],
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
}));
