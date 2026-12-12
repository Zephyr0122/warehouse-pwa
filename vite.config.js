import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler|sweetalert2|sortablejs)\//.test(id)) {
            return 'vendor';
          }
          return undefined;
        },
      },
    },
  },
});
