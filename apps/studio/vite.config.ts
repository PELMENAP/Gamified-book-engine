import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import {
  buildStudioPayload,
  isInsideNotesDir,
  resolveStudioBookDir,
  STUDIO_DEBOUNCE_MS,
  writeStudioSnapshot,
} from './studio-backend.ts'

const STUDIO_ROOT = dirname(fileURLToPath(import.meta.url))
const FIXTURE_BOOK_DIR = resolve(STUDIO_ROOT, '../../packages/compiler/test/fixtures')
const STATIC_SNAPSHOT_FILE = join(STUDIO_ROOT, 'public/studio-data.json')

function studioPlugin(localDemo: boolean): Plugin {
  const configuredDir = localDemo ? resolve(STUDIO_ROOT, '../../book') :
    process.env['GBE_BOOK_DIR'] !== undefined && process.env['GBE_BOOK_DIR'].trim().length > 0
      ? resolveStudioBookDir(process.env['GBE_BOOK_DIR'])
      : FIXTURE_BOOK_DIR

  return {
    name: 'gbe-studio-backend',
    buildStart() {
      writeStudioSnapshot(FIXTURE_BOOK_DIR, STATIC_SNAPSHOT_FILE)
    },
    configureServer(server) {
      const clients = new Set<ServerResponse>()
      let timer: ReturnType<typeof setTimeout> | null = null

      const broadcastRebuild = (): void => {
        const message = `event: rebuild\ndata: ${JSON.stringify({ builtAtMs: Date.now() })}\n\n`
        for (const res of clients) {
          res.write(message)
        }
      }

      let watcher: FSWatcher | null = null
      try {
        watcher = watch(configuredDir, { recursive: true }, (_event, filename) => {
          if (filename === null || filename === undefined) return
          const full = join(configuredDir, filename)
          if (isInsideNotesDir(configuredDir, full)) return
          if (!filename.endsWith('.bmd') && !filename.endsWith('.yaml')) return
          if (timer !== null) clearTimeout(timer)
          timer = setTimeout(() => {
            timer = null
            broadcastRebuild()
          }, STUDIO_DEBOUNCE_MS)
        })
      } catch {
        watcher = null
      }

      server.httpServer?.once('close', () => {
        if (timer !== null) clearTimeout(timer)
        watcher?.close()
        for (const res of clients) res.end()
        clients.clear()
      })

      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const rawUrl = req.url ?? '/'
        const parsed = new URL(rawUrl, 'http://127.0.0.1')
        if (localDemo && parsed.pathname.startsWith('/api/studio')) {
          const host = req.headers.host
          const origin = req.headers.origin
          if (req.socket.remoteAddress !== '127.0.0.1' || !host || !/^127\.0\.0\.1(:\d+)?$/.test(host) ||
              (origin && origin !== 'http://' + host) || req.headers['sec-fetch-site'] === 'cross-site') {
            res.writeHead(403)
            res.end()
            return
          }
        }
        if (parsed.pathname === '/api/studio/events') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          })
          res.write(': connected\n\n')
          clients.add(res)
          req.on('close', () => {
            clients.delete(res)
          })
          return
        }
        if (parsed.pathname === '/api/studio') {
          const chapterParam = parsed.searchParams.get('chapter') ?? undefined
          let payload: ReturnType<typeof buildStudioPayload>
          try {
            payload = buildStudioPayload(configuredDir, chapterParam, localDemo)
          } catch {
            res.writeHead(422, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            res.end(JSON.stringify({ error: 'Не удалось прочитать локальный исходник.' }))
            return
          }
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          res.end(`${JSON.stringify(payload)}\n`)
          return
        }
        next()
      })
    },
  }
}

export default defineConfig(({ command, mode }) => ({
  base: './',
  plugins: [studioPlugin(command === 'serve' && mode === 'demo')],
  server: {
    host: '127.0.0.1',
    cors: false,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/keys/**', '**/book/**'] },
  },
  build: {
    outDir: '../../dist/studio',
    emptyOutDir: true,
    target: 'es2022',
    modulePreload: { polyfill: false },
  },
}))
