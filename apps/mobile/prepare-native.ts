import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractionRules, privateReaderManifest } from './backup.ts'

const root = dirname(fileURLToPath(import.meta.url))
const product = process.env['GBE_STORE_PRODUCT']
if (product !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,255}$/.test(product)) throw new Error('Invalid product')

function sourcePath(relative: string): string {
  const segments = (product && /^(?:android|ios)\//.test(relative) ? 'dist/native-store/' + relative : relative).split('/')
  let path = root
  for (const [index, segment] of segments.entries()) {
    path = join(path, segment)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (index < segments.length - 1) {
      if (!stat?.isDirectory()) throw new Error('Expected generated Capacitor directory: ' + segment)
    } else if (stat && (!stat.isFile() || stat.nlink !== 1)) {
      throw new Error('Unsafe native source path')
    }
  }
  return path
}

function content(path: string) {
  return readFileSync(path, 'utf8')
}

function replace(path: string, before: string, after: string) {
  if (before === after) return
  const temp = path + '.gbe-' + process.pid
  writeFileSync(temp, after, { flag: 'wx', mode: lstatSync(path).mode })
  try {
    if (content(path) !== before) throw new Error('Native source changed during installation')
    renameSync(temp, path)
  } catch (error) {
    unlinkSync(temp)
    throw error
  }
}

function installBilling(base: string, id: string) {
  const publicKey = process.env['GBE_PLAY_PUBLIC_KEY'] ?? ''
  if (!/^[A-Za-z0-9+/]{128,2048}={0,2}$/.test(publicKey)) throw new Error('Missing Play public key')
  const gradle = sourcePath('android/app/build.gradle')
  const manifest = sourcePath('android/app/src/main/AndroidManifest.xml')
  const source = content(sourcePath('native/android/GbeStorePlugin.java'))
  const target = sourcePath(base + 'GbeStorePlugin.java')
  const settings = content(gradle)
  const xml = content(manifest)
  const billing = [
    'android {',
    '    buildFeatures { buildConfig true }',
    '    defaultConfig {',
    `        buildConfigField 'String', 'GBE_STORE_PRODUCT', '"${id}"'`,
    `        buildConfigField 'String', 'GBE_PLAY_PUBLIC_KEY', '"${publicKey}"'`,
    '    }',
    '}',
    "dependencies { implementation 'com.android.billingclient:billing:9.2.1' }",
  ].join('\n')
  if (!settings.includes(billing) && /GBE_STORE_PRODUCT|com\.android\.billingclient/.test(settings)) {
    throw new Error('Existing billing settings require manual integration')
  }
  if (!xml.includes('</manifest>')) throw new Error('Missing Android manifest')
  if (lstatSync(target, { throwIfNoEntry: false })) {
    if (content(target) !== source) throw new Error('Existing store plugin differs')
  } else writeFileSync(target, source, { flag: 'wx' })
  if (!settings.includes(billing)) replace(gradle, settings, settings + '\n' + billing + '\n')
  if (!xml.includes('android.permission.ACCESS_NETWORK_STATE')) {
    replace(manifest, xml, xml.replace('</manifest>',
      '    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />\n</manifest>'))
  }
}

function installPrivacyRules() {
  const manifest = sourcePath('android/app/src/main/AndroidManifest.xml')
  const rules = sourcePath('android/app/src/main/res/xml/gbe_extraction_rules.xml')
  const before = content(manifest)
  const after = privateReaderManifest(before)
  if (lstatSync(rules, { throwIfNoEntry: false })) {
    if (content(rules) !== extractionRules) throw new Error('Custom Android extraction rules require manual integration')
  } else writeFileSync(rules, extractionRules, { flag: 'wx' })
  replace(manifest, before, after)
}

function installAndroid() {
  const base = 'android/app/src/main/java/org/gbe/reader/fixture/'
  const activity = sourcePath(base + 'MainActivity.java')
  const target = sourcePath(base + 'GbeAudioSessionPlugin.java')
  const source = content(sourcePath('native/android/GbeAudioSessionPlugin.java'))
  const before = content(activity)
  const simple = /^package\s+org\.gbe\.reader\.fixture;\s+import\s+com\.getcapacitor\.BridgeActivity;\s+public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{\s*\}\s*$/
  const hook = [
    'public class MainActivity extends BridgeActivity {',
    '    @Override',
    '    public void onCreate(android.os.Bundle state) {',
    '        registerPlugin(GbeAudioSessionPlugin.class);',
    ...(product ? ['        registerPlugin(GbeStorePlugin.class);'] : []),
    '        super.onCreate(state);',
    '    }',
    '}',
  ].join(before.includes('\r\n') ? '\r\n' : '\n')
  if (!simple.test(before) && !before.includes(hook)) throw new Error('Custom MainActivity requires manual integration')
  const after = before.includes(hook) ? before : before.replace(/public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{\s*\}/, hook)
  if (lstatSync(target, { throwIfNoEntry: false })) {
    if (content(target) !== source) throw new Error('Existing Android audio plugin differs')
  } else {
    writeFileSync(target, source, { flag: 'wx' })
  }
  installPrivacyRules()
  if (product) installBilling(base, product)
  replace(activity, before, after)
}

function installIos() {
  const delegate = sourcePath('ios/App/App/AppDelegate.swift')
  const storyboard = sourcePath('ios/App/App/Base.lproj/Main.storyboard')
  const audio = content(sourcePath('native/ios/GbeAudioSessionPlugin.swift'))
  const source = product
    ? audio.replace('bridge?.registerPluginInstance(GbeAudioSessionPlugin())',
      'bridge?.registerPluginInstance(GbeAudioSessionPlugin())\n        bridge?.registerPluginInstance(GbeStorePlugin())') +
      '\nprivate let gbeStoreProduct = "' + product + '"\n' + content(sourcePath('native/ios/GbeStorePlugin.swift'))
    : audio
  const before = content(delegate)
  const scene = content(storyboard)
  const original = 'customClass="CAPBridgeViewController" customModule="Capacitor"'
  const replacement = 'customClass="GbeBridgeViewController" customModule="App" customModuleProvider="target"'
  if (scene.split(original).length + scene.split(replacement).length !== 3) {
    throw new Error('Custom storyboard requires manual integration')
  }
  if (!before.includes('class AppDelegate:') || !before.includes('import Capacitor')) {
    throw new Error('Custom AppDelegate requires manual integration')
  }
  if (!before.includes(source) && /GbeAudioSessionPlugin|GbeBridgeViewController/.test(before)) {
    throw new Error('Existing iOS audio plugin differs')
  }
  const after = before.includes(source) ? before : before + '\n' + source
  replace(delegate, before, after)
  replace(storyboard, scene, scene.replace(original, replacement))
}

if (process.argv.length !== 3) throw new Error('Expected one native channel')
const channel = process.argv[2]
if (channel === 'android') installAndroid()
else if (channel === 'ios') installIos()
else throw new Error('Expected android or ios')
console.log('Installed native reader services for ' + channel)
