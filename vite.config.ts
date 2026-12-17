import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',   // works at any web address, including inside a folder
  plugins: [react(), tailwindcss()],
  server: { port: 5199, strictPort: true },
});
