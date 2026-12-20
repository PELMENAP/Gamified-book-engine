import { readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize, resolve, sep } from 'node:path'

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

function createStaticServer(rootDir: string): Server {
  const rootPrefix = rootDir.endsWith(sep) ? rootDir : `${rootDir}${sep}`
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const rawUrl = req.url ?? '/'
    const pathPart = rawUrl.split('?')[0] ?? '/'
    let decoded: string
    try {
      decoded = decodeURIComponent(pathPart)
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    const relPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '')
    const fullPath = resolve(rootDir, normalize(relPath))
    if (fullPath !== rootDir && !fullPath.startsWith(rootPrefix)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Forbidden')
      return
    }
    try {
      const stats = statSync(fullPath)
      if (!stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not Found')
        return
      }
      const ext = extname(fullPath).toLowerCase()
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream'
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(readFileSync(fullPath))
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not Found')
    }
  })
}

export async function startServer(rootDir: string): Promise<{ server: Server; url: string }> {
  const server = createStaticServer(rootDir)
  await new Promise<void>((res, rej) => {
    server.once('error', rej)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', rej)
      res()
    })
  })
  const addr = server.address() as AddressInfo
  return { server, url: `http://127.0.0.1:${addr.port}/` }
}

export async function stopServer(server: Server): Promise<void> {
  await new Promise<void>((res) => {
    server.close(() => res())
  })
}
