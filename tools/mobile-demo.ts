import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fixtureFragments, scanDirectory } from './leakcheck.ts'
import { withDemoBook } from './lib/demo-book.ts'
import { abs, rel } from './lib/repo.ts'

const profiles = ['GBE_RELEASE_ID', 'GBE_RELEASE_TEST', 'GBE_RELEASE_CHANNEL', 'GBE_PROBE_PLATFORM',
  'GBE_STORE_PRODUCT', 'GBE_PREVIEW_CHAPTERS', 'GBE_BOOK_DIR']
if (profiles.some(name => process.env[name] !== undefined)) throw new Error('Expected a standalone demo environment')

const project = abs('apps/mobile/android')
withDemoBook((book, iterations) => {
  execFileSync(process.execPath, [abs('apps/mobile/native.ts'), 'android'], {
    env: { ...process.env, GBE_BOOK_DIR: book, GBE_LOCK_ITERATIONS: iterations },
    stdio: 'inherit', windowsHide: true,
  })
})

const assets = join(project, 'app/src/main/assets/public')
const { errors } = scanDirectory(assets, fixtureFragments('book/demo'), true)
if (errors.length) throw new Error(errors.join('\n'))

const home = process.env['JAVA_HOME']
const java = home ? join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java'
execFileSync(java, ['-classpath', 'gradle/wrapper/gradle-wrapper.jar', 'org.gradle.wrapper.GradleWrapperMain',
  ':app:assembleDebug'], { cwd: project, stdio: 'inherit', windowsHide: true })
console.log('Android demo: ' + rel(join(project, 'app/build/outputs/apk/debug/app-debug.apk')))
