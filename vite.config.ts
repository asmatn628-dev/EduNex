import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(({ command }) => {
  let disableWs = false;
  const isServe = command === 'serve';
  const buildMeta = {
    deploymentId:
      (isServe && process.env.EDUNEX_RUNTIME_DEPLOY_ID) ||
      process.env.VERCEL_DEPLOYMENT_ID ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      process.env.CF_PAGES_COMMIT_SHA ||
      (isServe ? 'dev-local' : `build-${Date.now().toString(36)}`),
    deployedAt:
      (isServe && process.env.EDUNEX_RUNTIME_DEPLOY_TIME) ||
      process.env.VERCEL_DEPLOYMENT_CREATED_AT ||
      new Date().toISOString(),
    commitSha: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 12),
    env: process.env.VERCEL_ENV || process.env.NODE_ENV || (isServe ? 'development' : 'production'),
  };

  return {
    define: {
      __APP_VERSION_META__: JSON.stringify(buildMeta),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [],
        manifest: {
          id: '/',
          name: 'EduNex',
          short_name: 'EduNex',
          description: 'EduNex — One Platform. Every Institution. Multi-institute school management with offline sync, timetables, attendance alerts, PDF report cards, fees, and payroll.',
          theme_color: '#1B4332',
          background_color: '#FAF8F4',
          display: 'standalone',
          orientation: 'any',
          start_url: '/',
          scope: '/',
          categories: ['education', 'productivity'],
          prefer_related_applications: false,
          shortcuts: [
            {
              name: 'Sign In',
              short_name: 'Sign In',
              description: 'Open the EduNex campus portal',
              url: '/login',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'E-Sheets',
              short_name: 'E-Sheets',
              description: 'Open branded practice E-Sheets',
              url: '/ESheet/',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Plans',
              short_name: 'Plans',
              description: 'View campus pricing plans',
              url: '/plans',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
          ],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          importScripts: ['/push-sw.js'],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: ['**/version.json', 'src/assets/**', 'assets/html2canvas-*.js', 'assets/pdfGenerator-*.js', 'assets/index.es-*.js'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/version\.json$/,
            /^\/ESheet\//,
            /^\/robots\.txt$/i,
            /^\/sitemap\.xml$/i,
            /^\/google[a-z0-9]+\.html$/i,
          ],
          runtimeCaching: [
            {
              urlPattern: /\/(?:api\/version|version\.json)(?:\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\.(?:jpg|jpeg|webp)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'edunex-images-cache',
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          if (fs.existsSync(distDir)) {
            fs.writeFileSync(
              path.join(distDir, 'version.json'),
              JSON.stringify(buildMeta, null, 2),
              'utf8'
            );
          }
        },
      },
      {
        name: 'google-search-console-verification-meta',
        transformIndexHtml(html) {
          const rawCode = (
            process.env.VITE_GOOGLE_SITE_VERIFICATION ||
            process.env.GOOGLE_SITE_VERIFICATION ||
            ''
          ).trim();
          const safeCode = rawCode.replace(/[^A-Za-z0-9_-]/g, '');
          if (!safeCode) return html;
          return html.replace(
            '</head>',
            `    <meta name="google-site-verification" content="${safeCode}" />\n  </head>`
          );
        },
      },
      {
        name: 'disable-vite-client-ws-when-hmr-off',
        apply: 'serve',
        configResolved(config) {
          disableWs = config.server.hmr === false || config.server.ws === false;
        },
        transform(code, id) {
          if (!disableWs) return null;
          const cleanId = id.split('?')[0].replace(/\\/g, '/');
          if (!cleanId.endsWith('/vite/dist/client/client.mjs')) return null;
          const patched = code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR WebSocket disabled */'
            )
            .replace(
              'setupForwardConsoleHandler(transport, forwardConsole);',
              '/* console forward disabled */'
            )
            .replace(
              'else throw new SendBeforeConnectError("send was called before connect");',
              'else return;'
            )
            .replace(
              'else throw new SendBeforeConnectError("invoke was called before connect");',
              'else return undefined;'
            );
          return patched !== code ? { code: patched, map: null } : null;
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      ...(process.env.DISABLE_HMR === 'true'
        ? { hmr: false as const, ws: false as const, watch: null }
        : { watch: {} }),
    },
  };
});
