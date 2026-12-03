import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {baseHeaders, productionHeaders} from './securityHeaders';

const root = import.meta.dirname;

export default defineConfig(({mode}) => {
  // Lee frontend/.env (sin prefijo VITE_: estas variables solo las usa Vite, no llegan al navegador)
  const env = loadEnv(mode, root, '');
  const port = Number(env.FRONTEND_PORT) || 5173;
  const backendUrl = env.BACKEND_URL || 'http://localhost:4100';

  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." still resolve in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(root, 'dist');
          const srcAssets = path.resolve(root, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Dos páginas: el Bufé criollo (index.html) y la sección Nikkei (nikkei.html)
    build: {
      rollupOptions: {
        input: {
          bufe: path.resolve(root, 'index.html'),
          nikkei: path.resolve(root, 'nikkei.html'),
          admin: path.resolve(root, 'admin.html'),
          repartidor: path.resolve(root, 'repartidor.html'),
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(root, '.'),
      },
    },
    server: {
      port,
      strictPort: true,
      // Sin CSP en desarrollo (Vite inyecta scripts propios); la CSP completa se prueba con `npm run preview`
      headers: baseHeaders,
      host: '0.0.0.0',
      // Las llamadas a /api se reenvían al backend
      proxy: {
        '/api': backendUrl,
      },
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      port,
      headers: productionHeaders(env),
      proxy: {
        '/api': backendUrl,
      },
    },
  };
});
