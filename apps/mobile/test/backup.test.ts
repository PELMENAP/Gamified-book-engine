import { expect, it } from 'vitest'
import { extractionRules, privateReaderManifest } from '../backup.ts'

it('disables Android backups and attaches the transfer policy only once', () => {
  const source = '<application\r\n  android:allowBackup="true" android:label="@string/app_name">'
  const result = privateReaderManifest(source)
  expect(result).toContain('android:allowBackup="false"')
  expect(result).toContain('android:dataExtractionRules="@xml/gbe_extraction_rules"')
  expect(result).toContain('android:label="@string/app_name"')
  expect(privateReaderManifest(result)).toBe(result)
})

it.each(['cloud-backup', 'device-transfer'])('excludes local reader data from %s', section => {
  const rules = extractionRules.split(`<${section}>`)[1]?.split(`</${section}>`)[0]
  for (const domain of ['root', 'file', 'sharedpref', 'database', 'external', 'device_file', 'device_sharedpref']) {
    expect(rules).toContain(`<exclude domain="${domain}" path="." />`)
  }
})

it.each(['fullBackupContent', 'dataExtractionRules'])('preserves a custom %s policy', name => {
  expect(() => privateReaderManifest(`<application android:allowBackup="true" android:${name}="@xml/custom">`))
    .toThrow('manual integration')
})
