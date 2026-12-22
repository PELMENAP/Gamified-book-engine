import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import type { StoreAccount } from '@gbe/format'
import { createIndexedDbAccount } from '../src/index.ts'

const account = (plate: number): StoreAccount => ({
  schemaVersion: 1, name: '', plate, shelf: [], ledger: [{ kind: 'opening', bookId: null, amount: 1, at: 0 }],
})

describe('createIndexedDbAccount', () => {
  it('starts empty and stores what the change returns', async () => {
    const port = createIndexedDbAccount({ indexedDB: new IDBFactory() })
    expect(await port.load()).toBeNull()
    await port.update(stored => {
      expect(stored).toBeNull()
      return account(1)
    })
    expect(await port.load()).toEqual(account(1))
  })

  it('leaves the record alone when the change is refused or fails', async () => {
    const port = createIndexedDbAccount({ indexedDB: new IDBFactory() })
    await port.update(() => account(1))
    expect(await port.update(() => null)).toBeNull()
    await expect(port.update(() => { throw new Error('broken') })).rejects.toThrow()
    expect(await port.load()).toEqual(account(1))
  })

  it('applies changes from two tabs one after the other', async () => {
    const indexedDB = new IDBFactory()
    const tabs = [createIndexedDbAccount({ indexedDB }), createIndexedDbAccount({ indexedDB })]
    const bump = (stored: unknown) => account(((stored as StoreAccount | null)?.plate ?? 0) + 1)
    await Promise.all(Array.from({ length: 10 }, (_, i) => tabs[i % 2]!.update(bump)))
    expect(await tabs[0]!.load()).toEqual(account(10))
  })
})
