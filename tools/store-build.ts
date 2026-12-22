import { join } from 'node:path'
import { abs } from './lib/repo.ts'
import { addInstallFiles, buildSite, featureStyles, serveSite, type SiteFiles } from './lib/site.ts'
import { CATALOG_FILE, prepareStoreFiles } from './lib/store-site.ts'

const command = process.argv[2]
if (command !== 'dev' && command !== 'build') throw new Error('Unknown store command')
const root = abs('apps/store')
const reader = abs('apps/pwa')
const files: SiteFiles = new Map()
await prepareStoreFiles(files)
const install = addInstallFiles(reader, files)

if (command === 'dev') {
  await serveSite({ root, define: {}, files, styles: [join(reader, 'src', 'styles.css'), ...featureStyles(reader), ...featureStyles(root)] })
} else {
  await buildSite({
    root, define: {}, files, output: join(abs('dist'), 'store'), emptyOutput: true,
    precache: [...install, CATALOG_FILE], navigateFallback: '/index.html',
  })
}
