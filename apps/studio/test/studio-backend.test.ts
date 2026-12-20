import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { IR_FORMAT } from '@gbe/format'
import { buildStudioPayload, resolveStudioBookDir } from '../studio-backend.ts'

const tempDirs: string[] = []

function makeTempCopyOfFixtures(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gbe-studio-'))
  tempDirs.push(dir)
  cpSync(resolve('packages/compiler/test/fixtures'), dir, { recursive: true })
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  }
})

describe('studio backend', () => {
  it('builds a valid IR_FORMAT=1 studio payload with lint stats, card costs, and maxDecayStage', () => {
    const payload = buildStudioPayload(resolve('packages/compiler/test/fixtures'), 'ch01')
    expect(payload.compileErrors).toEqual([])
    expect(payload.chapter).not.toBeNull()
    expect((payload.chapter as Record<string, unknown>)['format']).toBe(IR_FORMAT)
    expect(payload.deck.cards.length).toBeGreaterThan(0)
    expect(payload.laws.length).toBeGreaterThan(0)
    expect(payload.lint.cardCosts.length).toBeGreaterThan(0)
    expect(payload.lint.matrix.variantsChecked).toBeGreaterThan(0)
    expect(payload.maxDecayStage).toBeGreaterThan(0)
  })

  it('strictly excludes notes/ directories even with broken .bmd files and rejects notes override', () => {
    const dir = makeTempCopyOfFixtures()
    mkdirSync(join(dir, 'parts', 'notes'), { recursive: true })
    writeFileSync(join(dir, 'parts', 'notes', 'bad.bmd'), '::unknown{broken\n', 'utf8')
    mkdirSync(join(dir, 'notes'), { recursive: true })
    writeFileSync(join(dir, 'notes', 'secret.bmd'), '::unknown{broken\n', 'utf8')

    const payload = buildStudioPayload(dir, 'ch01')
    expect(payload.compileErrors).toEqual([])
    expect(payload.chapters).not.toContain('notes')

    expect(() => resolveStudioBookDir(join(dir, 'notes'))).toThrow()
  })

  it('surfaces compile errors cleanly with file:line:col when .bmd markup is broken', () => {
    const dir = makeTempCopyOfFixtures()
    writeFileSync(join(dir, 'parts', '01', 'ch01', 's01.bmd'), '::scene{id=ch01.s01}\n::bogus\n', 'utf8')

    const payload = buildStudioPayload(dir, 'ch01')
    expect(payload.chapter).toBeNull()
    expect(payload.compileErrors.length).toBeGreaterThan(0)
    expect(payload.compileErrors[0]).toMatch(/s01\.bmd:\d+:\d+/)
  })
})
