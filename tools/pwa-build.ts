import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { build, createServer } from 'vite'
import { generateSW } from 'workbox-build'
import { prepareDemoFixture } from './lib/demo-book.ts'
import { preparePwaFixture } from './lib/pwa-fixture.ts'
import { abs, rel, ROOT } from './lib/repo.ts'

const MAX_TRACKS = 64
const MAX_AUDIO_BYTES = 8 * 1024 * 1024
const MAX_TOTAL_BYTES = 64 * 1024 * 1024
const MAX_TRACK_SECONDS = 120
const ID3_HEADER = 10
const ID3_VERSION = 3
const ID3_FLAGS = 5
const ID3_SIZE = 6
const ID3_FOOTER_FLAG = 0x10
const ID3V1_LENGTH = 128
const FRAME_HEADER = 4
const MPEG1_LAYER3_MASK = 0xfffe
const MPEG1_LAYER3 = 0xfffa
const FRAME_PARAMETERS = 2
const FRAME_SAMPLES = 1152
const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const SAMPLE_RATES = [44100, 48000, 32000]

function audioFrames(bytes: Buffer) {
  let start = 0
  let end = bytes.length
  if (bytes.toString('latin1', 0, ID3_VERSION) === 'ID3') {
    const version = bytes[ID3_VERSION]
    if (version === undefined || version < 2 || version > 4 || end < ID3_HEADER) throw new Error('Invalid MP3 metadata')
    for (let i = ID3_SIZE; i < ID3_HEADER; i++) {
      const value = bytes[i]!
      if (value >= 128) throw new Error('Invalid MP3 tag size')
      start = start * 128 + value
    }
    start += ID3_HEADER
    if (version === 4 && (bytes[ID3_FLAGS]! & ID3_FOOTER_FLAG)) start += ID3_HEADER
  }
  const tag = end - ID3V1_LENGTH
  if (tag >= start && bytes.toString('latin1', tag, tag + 'TAG'.length) === 'TAG') end = tag
  let rate = 0
  let frames = 0
  let offset = start
  while (offset + FRAME_HEADER <= end) {
    if ((bytes.readUInt16BE(offset) & MPEG1_LAYER3_MASK) !== MPEG1_LAYER3) throw new Error('Expected MPEG-1 Layer III')
    const parameters = bytes[offset + FRAME_PARAMETERS]!
    const bitrate = BITRATES[parameters >>> 4]
    const sampleRate = SAMPLE_RATES[(parameters >>> 2) & 3]
    if (!bitrate || !sampleRate || (rate && rate !== sampleRate)) throw new Error('Invalid MP3 rate')
    rate = sampleRate
    const padding = (parameters >>> 1) & 1
    offset += Math.floor(FRAME_SAMPLES * bitrate * 1000 / (8 * rate)) + padding
    frames++
  }
  if (offset !== end || frames < 2 || frames * FRAME_SAMPLES > MAX_TRACK_SECONDS * rate) {
    throw new Error('Invalid MP3 length')
  }
  return bytes.subarray(start, end)
}

function audioCatalog(files: Map<string, Buffer>) {
  const input = process.env['GBE_WEB_AUDIO_DIR']
  if (input === undefined) return null
  if (!input.trim()) throw new Error('Expected a dedicated audio directory')
  const directory = resolve(ROOT, input)
  if (directory.split(sep).some(part => /^(?:notes|keys|node_modules|dist|\.git)$/i.test(part))) {
    throw new Error('Invalid audio directory')
  }
  for (let path = directory; path !== dirname(path); path = dirname(path)) {
    if (!lstatSync(path).isDirectory()) throw new Error('Expected a local audio directory without links')
  }
  const entries = readdirSync(directory, { withFileTypes: true })
  if (!entries.length || entries.length > MAX_TRACKS) throw new Error('Invalid audio track count')
  let total = 0
  const catalog: Record<string, { sha256: string; size: number }> = {}
  for (const entry of entries) {
    const track = /^([a-zA-Z0-9_-][a-zA-Z0-9._-]{0,127})\.mp3$/.exec(entry.name)?.[1]
    if (!entry.isFile() || !track) throw new Error('Expected only local MP3 tracks')
    const file = join(directory, entry.name)
    const info = lstatSync(file)
    total += info.size
    if (!info.isFile() || info.nlink !== 1 || info.size < FRAME_HEADER || info.size > MAX_AUDIO_BYTES ||
      total > MAX_TOTAL_BYTES) throw new Error('Invalid audio file or size')
    const source = readFileSync(file)
    if (source.length !== info.size) throw new Error('Audio file changed during build')
    const audio = audioFrames(source)
    const sha256 = createHash('sha256').update(audio).digest('hex')
    const id = createHash('sha256').update(track).digest('hex')
    catalog[id] = { sha256, size: audio.length }
    files.set(`audio/${sha256}.mp3`, audio)
  }
  return catalog
}

const EMPTY_STYLE = '\0gbe-empty-style'
const command = process.argv[2]
if (command !== 'prepare' && command !== 'dev' && command !== 'demo' && command !== 'build') throw new Error('Unknown PWA command')
const { files, trust, sales } = command === 'demo' ? prepareDemoFixture() : preparePwaFixture()
const root = abs('apps/pwa')
const installFiles = [
  'install/reader.webmanifest',
  'install/reader-192.png',
  'install/reader-512.png',
  'install/reader-maskable-512.png',
  'install/apple-touch-icon.png',
]
if (!lstatSync(join(root, 'install')).isDirectory()) throw new Error('Invalid reader installation directory')
for (const name of installFiles) {
  const file = join(root, name)
  const info = lstatSync(file)
  if (!info.isFile() || info.nlink !== 1) throw new Error('Invalid reader installation asset')
  files.set(name, readFileSync(file))
}
const audio = audioCatalog(files)
const define = { __GBE_WEB_TRUST__: JSON.stringify(trust), __GBE_WEB_AUDIO__: JSON.stringify(audio) }
if (command !== 'build') console.log(`PWA test activation file: ${rel(sales)}`)

if (command === 'dev' || command === 'demo') {
  const featureStyles = readdirSync(join(root, 'src')).filter((name) => name.endsWith('.css') && name !== 'styles.css')
  const server = await createServer({
    root, define,
    server: { host: true },
    plugins: [{
      name: 'gbe-linked-styles',
      enforce: 'pre',
      resolveId: (id, importer) => id.endsWith('.css') && importer?.endsWith('.ts') ? EMPTY_STYLE : null,
      load: (id) => id === EMPTY_STYLE ? 'export {}' : null,
      transformIndexHtml: () => featureStyles.map((name) => ({
        tag: 'link', injectTo: 'head' as const, attrs: { rel: 'stylesheet', href: `./src/${name}` },
      })),
    }, {
      name: 'gbe-encrypted-fixture',
      configureServer(dev) {
        dev.middlewares.use((request, response, next) => {
          const path = new URL(request.url ?? '/', 'http://localhost').pathname.slice(1)
          const bytes = files.get(path)
          if (!bytes) return next()
          response.setHeader('Cache-Control', 'no-store')
          response.setHeader('Content-Type', path.endsWith('.webmanifest') ? 'application/manifest+json' :
            path.endsWith('.png') ? 'image/png' : path.endsWith('.mp3') ? 'audio/mpeg' :
            path.endsWith('.json') ? 'application/json' : 'application/octet-stream')
          response.end(bytes)
        })
      },
    }],
  })
  await server.listen()
  server.printUrls()
} else if (command === 'build') {
  const release = process.env['GBE_RELEASE_TEST'] === '1' ? process.env['GBE_RELEASE_ID'] : undefined
  if (release !== undefined && !/^release-[A-Za-z0-9]{6}$/.test(release)) throw new Error('Invalid release identifier')
  const folder = process.env['GBE_PWA_OUT'] ?? 'pwa'
  if (!/^pwa(?:-[a-z]{1,32})?$/.test(folder)) throw new Error('Invalid PWA output folder')
  const output = release ? join(abs('dist'), release, 'web') : join(abs('dist'), folder)
  await build({ root, define, build: { outDir: output, emptyOutDir: !release } })
  for (const folder of ['packs', 'v', 'install']) mkdirSync(join(output, folder))
  if (audio) mkdirSync(join(output, 'audio'))
  for (const [file, bytes] of files) writeFileSync(join(output, file), bytes, { flag: 'wx' })
  const { warnings } = await generateSW({
    globDirectory: output,
    globPatterns: ['index.html', 'assets/**/*.{js,css}', ...installFiles],
    swDest: join(output, 'sw.js'),
    inlineWorkboxRuntime: true,
    clientsClaim: true,
    sourcemap: false,
    mode: 'production',
  })
  if (warnings.length) throw new Error(warnings.join('\n'))
}
