import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/assets/idli_cli/console/',
  build: {
    outDir: '../idli_cli/public/console',
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        entryFileNames: 'console.js',
        chunkFileNames: 'console-[name]-[hash].js',
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('fflate')) return undefined;
            return 'vendor';
          }
          if (
            id.includes('/src/api.js') ||
            id.includes('/src/components/Pagination.jsx') ||
            id.includes('/src/components/DeployMatrixPanel.jsx') ||
            id.includes('/src/components/DeploymentCard.jsx') ||
            id.includes('/src/components/DotMatrixChart.jsx') ||
            id.includes('/src/components/LoadingMascot.jsx') ||
            id.includes('/src/components/SiteBackground.jsx') ||
            id.includes('/src/components/Logo.jsx') ||
            id.includes('/src/components/ToastHost.jsx') ||
            id.includes('/src/components/CommandPalette.jsx')
          ) {
            return 'shared';
          }
        },
        assetFileNames: (assetInfo) => {
          if (assetInfo.name && assetInfo.name.endsWith('.css')) {
            return 'console.css';
          }
          return 'console-[name]-[hash][extname]';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://frappe.localhost',
    },
  },
});
