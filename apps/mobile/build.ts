import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { buildMobileFixture, buildMobileIapFixture } from '@gbe/compiler/mobile'

function readCatalog(file: string | undefined) {
  if (!file) return []
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!Array.isArray(raw) || raw.length > 64) throw new Error('Invalid audio catalog')
  return raw.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object' ||
        !('url' in entry) || typeof entry.url !== 'string' ||
        !('size' in entry) || typeof entry.size !== 'number' || !Number.isSafeInteger(entry.size) ||
        entry.size < 1 || entry.size > 32 * 1024 * 1024 ||
        !('sha256' in entry) || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new Error('Invalid audio entry')
    }
    const url = new URL(entry.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('Audio requires a public HTTPS source')
    }
    const track = 'track' in entry ? entry.track : entry.sha256
    if (typeof track !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(track)) throw new Error('Invalid audio track')
    return { track, url: url.href, size: entry.size, sha256: entry.sha256 }
  })
}

async function prepare() {
  const root = dirname(fileURLToPath(import.meta.url))
  const repo = resolve(root, '../..')
  const channel = process.argv[2]
  if (channel !== 'android' && channel !== 'ios') throw new Error('Expected android or ios')
  const bookDir = resolve(repo, process.env['GBE_BOOK_DIR'] ?? 'packages/compiler/test/fixtures')
  const lockCount = process.env['GBE_LOCK_ITERATIONS']
  const product = process.env['GBE_STORE_PRODUCT']
  const preview = process.env['GBE_PREVIEW_CHAPTERS']
  const iterations = lockCount === undefined ? undefined : Number(lockCount)
  if ((product === undefined) !== (preview === undefined) ||
      (product !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,255}$/.test(product)) ||
      (preview !== undefined && !/^[1-9]\d?$/.test(preview))) throw new Error('Invalid store profile')
  const purchase = product ? await buildMobileIapFixture(repo, bookDir, channel, Number(preview), iterations) : null
  const { files, trust, parts } = purchase ?? await buildMobileFixture(repo, bookDir, channel, iterations)
  const assets = readCatalog(process.env['GBE_AUDIO_CATALOG'])
  if (new Set(assets.map(asset => asset.track)).size !== assets.length) throw new Error('Repeated audio track')
  const origins = [...new Set(assets.map(asset => new URL(asset.url).origin))]
  const release = process.env['GBE_RELEASE_TEST'] === '1' ? process.env['GBE_RELEASE_ID'] : undefined
  if (release !== undefined && !/^release-[A-Za-z0-9]{6}$/.test(release)) throw new Error('Invalid release identifier')
  const output = release ? join(repo, 'dist', release, channel) : join(root, 'dist', 'app')
  await build({
    root,
    publicDir: false,
    base: './',
    define: {
      __GBE_NATIVE__: JSON.stringify({ channel, trust, assets, product }),
      __GBE_PREVIEW__: JSON.stringify(purchase?.previewParts ?? null),
      __GBE_PART_A__: JSON.stringify(parts[0]),
      __GBE_PART_B__: JSON.stringify(parts[1]),
    },
    plugins: [{
      name: 'gbe-approved-audio-hosts',
      transformIndexHtml(html) {
        return origins.length ? html.replace("connect-src 'self';", "connect-src 'self' " + origins.join(' ') + ';') : html
      },
    }],
    build: { outDir: output, emptyOutDir: !release, target: 'es2022', modulePreload: { polyfill: false } },
  })
  const packs = join(output, 'packs')
  mkdirSync(packs)
  for (const [file, bytes] of files) writeFileSync(join(packs, file), bytes, { flag: 'wx' })
  if (purchase) {
    const folder = join(output, 'preview')
    mkdirSync(folder)
    for (const [file, bytes] of purchase.previewFiles) writeFileSync(join(folder, file), bytes, { flag: 'wx' })
  }
  if (release) {
    writeFileSync(join(dirname(output), channel + '.profile.json'),
      JSON.stringify({ channel, product: product ?? null }), { flag: 'wx', mode: 0o600 })
  }
  process.stdout.write('Mobile test resources prepared for ' + channel + '.\n')
}

await prepare().catch(() => {
  process.stderr.write('Mobile resource build failed. Check source, test channel, lock iterations and audio configuration.\n')
  process.exitCode = 1
})
