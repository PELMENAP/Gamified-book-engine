import type { CapacitorConfig } from '@capacitor/cli'

const release = process.env['GBE_RELEASE_ID']
const channel = process.env['GBE_RELEASE_CHANNEL']
const probe = process.env['GBE_PROBE_PLATFORM']
const product = process.env['GBE_STORE_PRODUCT']
if (product !== undefined && (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,255}$/.test(product) || probe)) {
  throw new Error('Invalid store profile')
}
if (probe !== undefined) {
  if (probe !== 'android' && probe !== 'ios') throw new Error('Invalid probe platform')
  if (release !== undefined || channel !== undefined || process.env['GBE_RELEASE_TEST'] !== undefined) {
    throw new Error('Probe and release settings cannot be combined')
  }
  if (!['add', 'sync', 'open'].includes(process.argv[2] ?? '') || process.argv[3] !== probe) {
    throw new Error('Expected an explicit matching native probe target')
  }
}
if (release !== undefined && (!/^release-[A-Za-z0-9]{6}$/.test(release) ||
    (channel !== 'ios' && channel !== 'android'))) throw new Error('Invalid release identifier or channel')

const config: CapacitorConfig = probe ? {
  appId: 'org.gbe.probe.fixture',
  appName: 'Стенд читалки',
  webDir: '../../dist/probe',
  includePlugins: [],
  server: { androidScheme: 'https', iosScheme: 'capacitor' },
  android: { path: 'dist/native-probe/android', allowMixedContent: false },
  ios: { path: 'dist/native-probe/ios' },
} : {
  appId: 'org.gbe.reader.fixture',
  appName: 'Читалка',
  loggingBehavior: 'none',
  webDir: release ? '../../dist/' + release + '/' + channel : 'dist/app',
  server: { androidScheme: 'https', iosScheme: 'capacitor' },
  android: { allowMixedContent: false, ...(product ? { path: 'dist/native-store/android' } : {}) },
  ios: product ? { path: 'dist/native-store/ios' } : {},
}

export default config
