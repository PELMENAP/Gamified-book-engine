import { defineConfig, type HtmlTagDescriptor } from 'vite'

export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [{
    name: 'gbe-install-links',
    transformIndexHtml(): HtmlTagDescriptor[] {
      return [
        { tag: 'link', injectTo: 'head', attrs: { rel: 'manifest', href: './install/reader.webmanifest' } },
        {
          tag: 'link', injectTo: 'head',
          attrs: { rel: 'icon', href: './install/reader-192.png', sizes: '192x192', type: 'image/png' },
        },
        {
          tag: 'link', injectTo: 'head',
          attrs: { rel: 'apple-touch-icon', href: './install/apple-touch-icon.png', sizes: '180x180' },
        },
      ]
    },
  }],
  server: {
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/keys/**', '**/book/**', '**/public/packs/**'],
    },
  },
  build: {
    outDir: '../../dist/pwa',
    emptyOutDir: true,
    target: 'es2022',
    modulePreload: { polyfill: false },
  },
})
