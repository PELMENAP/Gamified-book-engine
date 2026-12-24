const domains = ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref']
const exclusions = domains.map(domain => `        <exclude domain="${domain}" path="." />`).join('\n')

export const extractionRules = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<data-extraction-rules>',
  '    <cloud-backup>', exclusions, '    </cloud-backup>',
  '    <device-transfer>', exclusions, '    </device-transfer>',
  '</data-extraction-rules>', '',
].join('\n')

export function privateReaderManifest(xml: string): string {
  const application = xml.match(/<application\b[^>]*>/g)
  const tag = application?.[0]
  if (!tag || application?.length !== 1) throw new Error('Expected one Android application')
  const policy = 'android:allowBackup="false" android:dataExtractionRules="@xml/gbe_extraction_rules"'
  if (tag.includes(policy)) return xml
  if (!tag.includes('android:allowBackup="true"') || /android:(dataExtractionRules|fullBackupContent)\s*=/.test(tag)) {
    throw new Error('Custom backup policy requires manual integration')
  }
  return xml.replace(tag, () => tag.replace('android:allowBackup="true"', policy))
}
