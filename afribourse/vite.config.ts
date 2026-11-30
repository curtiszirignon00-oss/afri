import { defineConfig, transformWithEsbuild } from 'vite';
import react from '@vitejs/plugin-react';
import { imagetools } from 'vite-imagetools';
import { VitePWA } from 'vite-plugin-pwa';
import type { Plugin, ResolvedConfig } from 'vite';
import { readFileSync, writeFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';

// Plugin qui supprime tous les commentaires sourceMappingURL des bundles finaux.
// Nécessaire car certains packages tiers (ex: rrweb via Amplitude) embarquent leurs
// propres références de source maps, même quand sourcemap:false est configuré.
// generateBundle couvre les chunks Rollup ; writeBundle couvre les workers rrweb
// émis en dehors du cycle principal de bundling.
function stripSourceMappingUrls(): Plugin {
  let resolvedOutDir = '';
  return {
    name: 'strip-source-mapping-urls',
    enforce: 'post',
    configResolved(config: ResolvedConfig) {
      resolvedOutDir = join(config.root, config.build.outDir ?? 'dist');
    },
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk' && typeof chunk.code === 'string') {
          chunk.code = chunk.code.replace(/^\/\/# sourceMappingURL=.+$/gm, '');
        }
        if (chunk.type === 'asset' && typeof chunk.source === 'string' && chunk.fileName.endsWith('.js')) {
          chunk.source = (chunk.source as string).replace(/^\/\/# sourceMappingURL=.+$/gm, '');
        }
      }
    },
    closeBundle() {
      // Post-process any JS files written to disk that still contain sourceMappingURL
      // (e.g. rrweb web worker scripts emitted outside Rollup's generateBundle scope)
      const assetsDir = join(resolvedOutDir, 'assets');
      let files: string[];
      try {
        files = readdirSync(assetsDir).filter(f => f.endsWith('.js'));
      } catch {
        return;
      }
      for (const file of files) {
        const filePath = join(assetsDir, file);
        const content = readFileSync(filePath, 'utf8');
        if (content.includes('sourceMappingURL')) {
          const cleaned = content.replace(/^\/\/# sourceMappingURL=.+$/gm, '');
          writeFileSync(filePath, cleaned, 'utf8');
        }
      }
    },
  };
}

// Module virtuel « virtual:brvm-news-meta » : la liste des articles BRVM SANS leur contenu
// (richContent / content). Le menu, l'accueil et les pastilles « nouveau » n'ont besoin que
// des titres et des dates ; sans cela, les ~120 ko de contenu partaient dans le fichier de
// démarrage. Source unique : src/data/brvm2026News.ts (rien à tenir à jour en double).
function brvmNewsMeta(): Plugin {
  const ID = 'virtual:brvm-news-meta';
  const RESOLVED = '\0' + ID;
  let source = '';
  return {
    name: 'brvm-news-meta',
    configResolved(config: ResolvedConfig) {
      source = join(config.root, 'src/data/brvm2026News.ts');
    },
    resolveId(id) {
      return id === ID ? RESOLVED : null;
    },
    async load(id) {
      if (id !== RESOLVED) return null;
      this.addWatchFile(source);
      const { code } = await transformWithEsbuild(readFileSync(source, 'utf8'), source, { loader: 'ts', format: 'esm' });
      const mod = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
      const meta = (mod.BRVM_NEWS as Record<string, unknown>[]).map((a) => {
        const rest = { ...a };
        delete rest.richContent;
        delete rest.content;
        return rest;
      });
      return `export const BRVM_NEWS_META = ${JSON.stringify(meta)};`;
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  // En production, les console.log / debug / info sont retirés du code livré (console.warn et
  // console.error restent : ils servent à la remontée d'erreurs). Sans effet en développement.
  esbuild: { pure: ['console.log', 'console.debug', 'console.info'] },
  resolve: {
    alias: {
      // Copie corrigée de la librairie de dessin (voir l'en-tête du fichier) : le paquet npm
      // n'est plus utilisé, nos correctifs s'appliquent ainsi en local comme en production.
      'lightweight-charts-line-tools': fileURLToPath(new URL('./vendor/lightweight-charts-line-tools/index.js', import.meta.url)),
    },
  },
  build: {
    sourcemap: false, // Ne jamais générer de source maps en production
  },
  plugins: [
    react(),
    brvmNewsMeta(),
    imagetools(),
    stripSourceMappingUrls(),
    VitePWA({
      registerType: 'autoUpdate',
      // Enregistrement fait UNE fois dans index.html (avec .catch). Le registerSW.js injecté
      // par le plugin faisait doublon et n'interceptait pas le refus : les robots Google
      // (Read-Aloud / rendu web) remplacent serviceWorker.register par une promesse rejetée
      // → « Unhandled rejection: Rejected » remonté au dashboard admin.
      injectRegister: false,
      includeAssets: [
        'images/logo_afribourse.png',
        'favicon.ico',
        'favicon-96x96.png',
        'apple-touch-icon.png',
        'AppImages/android/android-launchericon-192-192.png',
        'AppImages/android/android-launchericon-512-512.png',
      ],
      // manifest.json is in /public, no need to generate one
      manifest: false,
      workbox: {
        importScripts: ['/push-handler.js'],
        globPatterns: ['**/*.{js,css,html,ico,svg,woff2,woff,ttf}'],
        // Exclude large images from precache, they'll be cached at runtime
        globIgnores: ['**/screenshot/**', '**/AppImages/**'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024, // 3 MB
        // SPA: route all navigation to index.html
        // Exclude static files, XML, TXT and API routes from SW navigate fallback
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [
          /^\/sitemap\.xml$/,
          /^\/robots\.txt$/,
          /^\/[^/]+\.xml$/,
          /^\/[^/]+\.txt$/,
          /^\/api\//,
        ],
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        runtimeCaching: [
          // Google Fonts stylesheets
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'google-fonts-stylesheets',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
          // Google Fonts webfont files
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-webfonts',
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          // Images (logos, avatars, screenshots)
          {
            urlPattern: /\.(?:png|jpg|jpeg|svg|gif|webp|ico)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'images-cache',
              expiration: { maxEntries: 100, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          // API: Stocks (stale-while-revalidate for fast display + background refresh)
          {
            urlPattern: /^https:\/\/api\.africbourse\.com\/api\/stocks/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'stocks-cache',
              expiration: { maxEntries: 50, maxAgeSeconds: 3600 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          // API: Learning modules (cache-first, rarely changes)
          {
            urlPattern: /^https:\/\/api\.africbourse\.com\/api\/learning/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'learning-cache',
              expiration: { maxEntries: 100, maxAgeSeconds: 86400 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          // API: Leaderboard (network-first, changes often)
          {
            urlPattern: /^https:\/\/api\.africbourse\.com\/api\/leaderboard/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'leaderboard-cache',
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 20, maxAgeSeconds: 300 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          // API: All other endpoints (network-first with fallback)
          {
            urlPattern: /^https:\/\/api\.africbourse\.com\/api\//,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-cache',
              networkTimeoutSeconds: 10,
              expiration: { maxEntries: 100, maxAgeSeconds: 300 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: {
        enabled: false, // SW désactivé en dev pour éviter les conflits de cache
      },
    }),
  ],
  optimizeDeps: {
    exclude: ['lucide-react'],
    include: ['lightweight-charts'],
  },
});
