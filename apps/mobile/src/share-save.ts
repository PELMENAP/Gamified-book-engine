import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

export async function shareSave(content: string): Promise<void | 'cancelled'> {
  const path = 'gbe-save-' + crypto.randomUUID() + '.json'
  const directory = Directory.Cache
  try {
    const { uri } = await Filesystem.writeFile({ path, data: content, directory, encoding: Encoding.UTF8 })
    try {
      await Share.share({ title: 'Сохранение книги', files: [uri], dialogTitle: 'Сохранить копию' })
    } catch (error) {
      if (error instanceof Error && error.message === 'Share canceled') return 'cancelled'
      throw error
    }
  } finally {
    await Filesystem.deleteFile({ path, directory }).catch(() => undefined)
  }
}
