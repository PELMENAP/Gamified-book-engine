import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { build, createServer, normalizePath } from 'vite'
import { generateSW } from 'workbox-build'

const EMPTY_STYLE = '\0gbe-empty-style'
const INSTALL_FILES = ['reader.webmanifest', 'reader-192.png', 'reader-512.png', 'reader-maskable-512.png', 'apple-touch-icon.png']
const CONTENT_TYPES: readonly [string, string][] = [
  ['.webmanifest', 'application/manifest+json'], ['.png', 'image/png'], ['.mp3', 'audio/mpeg'], ['.json', 'application/json'],
]

export type SiteFiles = Map<string, Buffer>

interface SiteOptions {
  root: string
  define: Record<string, string>
  files: SiteFiles
}

export interface ServedSite extends SiteOptions {
  styles: readonly string[]
}

export interface BuiltSite extends SiteOptions {
  output: string
  emptyOutput: boolean
  precache: readonly string[]
  navigateFallback?: string
}

export function addInstallFiles(root: string, files: SiteFiles): string[] {
  if (!lstatSync(join(root, 'install')).isDirectory()) throw new Error('Invalid reader installation directory')
  return INSTALL_FILES.map((name) => {
    const file = join(root, 'install', name)
    const info = lstatSync(file)
    if (!info.isFile() || info.nlink !== 1) throw new Error('Invalid reader installation asset')
    files.set(`install/${name}`, readFileSync(file))
    return `install/${name}`
  })
}

export function featureStyles(root: string): string[] {
  const directory = join(root, 'src')
  return readdirSync(directory).filter((name) => name.endsWith('.css') && name !== 'styles.css').map((name) => join(directory, name))
}

function styleHref(root: string, file: string): string {
  const path = normalizePath(relative(root, file))
  return path.startsWith('..') ? `/@fs/${normalizePath(file).replace(/^\//, '')}` : `./${path}`
}

export async function serveSite({ root, define, files, styles }: ServedSite): Promise<void> {
  const server = await createServer({
    root, define,
    server: { host: true },
    plugins: [{
      name: 'gbe-linked-styles',
      enforce: 'pre',
      resolveId: (id, importer) => id.endsWith('.css') && /\.tsx?$/.test(importer ?? '') ? EMPTY_STYLE : null,
      load: (id) => id === EMPTY_STYLE ? 'export {}' : null,
      transformIndexHtml: () => styles.map((file) => ({
        tag: 'link', injectTo: 'head' as const, attrs: { rel: 'stylesheet', href: styleHref(root, file) },
      })),
    }, {
      name: 'gbe-site-files',
      configureServer(dev) {
        dev.middlewares.use((request, response, next) => {
          const path = new URL(request.url ?? '/', 'http://localhost').pathname.slice(1)
          const bytes = files.get(path)
          if (!bytes) return next()
          response.setHeader('Cache-Control', 'no-store')
          response.setHeader('Content-Type', CONTENT_TYPES.find(([ending]) => path.endsWith(ending))?.[1] ?? 'application/octet-stream')
          response.end(bytes)
        })
      },
    }],
  })
  await server.listen()
  server.printUrls()
}

export async function buildSite(site: BuiltSite): Promise<void> {
  const { root, define, files, output, emptyOutput, precache, navigateFallback } = site
  await build({ root, define, build: { outDir: output, emptyOutDir: emptyOutput, assetsInlineLimit: 0 } })
  for (const [name, bytes] of files) {
    const file = join(output, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, bytes, { flag: 'wx' })
  }
  const { warnings } = await generateSW({
    globDirectory: output,
    globPatterns: ['index.html', 'assets/**/*.{js,css,woff2}', ...precache],
    swDest: join(output, 'sw.js'),
    inlineWorkboxRuntime: true,
    clientsClaim: true,
    sourcemap: false,
    mode: 'production',
    ...(navigateFallback ? { navigateFallback } : {}),
  })
  if (warnings.length) throw new Error(warnings.join('\n'))
}
