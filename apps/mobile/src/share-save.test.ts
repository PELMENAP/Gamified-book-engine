import { beforeEach, expect, it, vi } from 'vitest'
import { Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { shareSave } from './share-save.ts'

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: { writeFile: vi.fn(), deleteFile: vi.fn() },
  Directory: { Cache: 'CACHE' }, Encoding: { UTF8: 'utf8' },
}))
vi.mock('@capacitor/share', () => ({ Share: { share: vi.fn() } }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(Filesystem.writeFile).mockResolvedValue({ uri: 'file:///cache/save.json' })
  vi.mocked(Filesystem.deleteFile).mockResolvedValue(undefined)
})

it('offers the temporary save then deletes it', async () => {
  vi.mocked(Share.share).mockResolvedValue({})
  await expect(shareSave('{}')).resolves.toBeUndefined()
  expect(Share.share).toHaveBeenCalledWith(expect.objectContaining({ files: ['file:///cache/save.json'] }))
  const [file] = vi.mocked(Filesystem.writeFile).mock.calls[0]!
  expect(Filesystem.deleteFile).toHaveBeenCalledWith({ path: file.path, directory: file.directory })
})

it('reports a dismissed Android chooser separately from an error', async () => {
  vi.mocked(Share.share).mockRejectedValue(new Error('Share canceled'))
  await expect(shareSave('{}')).resolves.toBe('cancelled')
  expect(Filesystem.deleteFile).toHaveBeenCalledOnce()
})

it.each(['write', 'share'])('cleans up after a %s failure and propagates it', async step => {
  const error = new Error('unavailable')
  vi.mocked(step === 'write' ? Filesystem.writeFile : Share.share).mockRejectedValue(error)
  await expect(shareSave('{}')).rejects.toBe(error)
  expect(Filesystem.deleteFile).toHaveBeenCalledOnce()
})
