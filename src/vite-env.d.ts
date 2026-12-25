/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface AppVersionMeta {
  deploymentId: string;
  deployedAt: string;
  commitSha?: string;
  env?: string;
  source?: 'vercel' | 'build' | 'runtime' | string;
}

declare const __APP_VERSION_META__: AppVersionMeta | undefined;

declare module 'pdfjs-dist/build/pdf.mjs';

