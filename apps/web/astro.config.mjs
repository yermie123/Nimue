import { defineConfig } from 'astro/config';
import solid from '@astrojs/solid-js';

const proxyTarget = process.env.API_PROXY_TARGET || 'http://localhost:3000';

export default defineConfig({
  output: 'static',
  integrations: [solid()],
  server: { host: '0.0.0.0', port: 4321 },
  vite: {
    server: {
      proxy: {
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
        },
      },
    },
  },
});
