import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isBlockId } from '@gbe/format'
import { describe, expect, it } from 'vitest'
import {
  assignBlockIds,
  checkReleaseBlockIds,
  formatBlockIdError,
  formatYamlError,
  loadTombstones,
  saveTombstones,
  serializeTombstones,
  validateTombstones,
} from '../src/index.ts'

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..')
const CLI_PATH = join(REPO_ROOT, 'packages', 'compiler', 'src', 'cli-ids.ts')

function sequenceGenerator(values: readonly string[]): () => string {
  let index = 0
  return () => {
    const value = values[index]
    index++
    if (value === undefined) throw new Error('test id sequence exhausted')
    return value
  }
}

function makeTempBook(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'gbe-ids-'))
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return root
}

function runCli(args: readonly string[]): { status: number; stderr: string } {
  try {
    execFileSync(process.execPath, [CLI_PATH, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { status: 0, stderr: '' }
  } catch (error) {
    const err = error as { status?: number; stderr?: string }
    return { status: err.status ?? 1, stderr: err.stderr ?? '' }
  }
}

describe('tombstones YAML', () => {
  it('validates canonical tombstones and round-trips base36 scalars safely', () => {
    const serialized = serializeTombstones(['true', '0000', 'null', '1e23', 'a7f3', '0000'])
    expect(serialized).toBe(
      ['format: 1', 'ids:', '  - "0000"', '  - "1e23"', '  - "a7f3"', '  - "null"', '  - "true"', ''].join('\n'),
    )
    const result = validateTombstones(serialized, 'tombstones.yaml')
    expect(result.errors.map(formatYamlError)).toEqual([])
    expect(result.value).toEqual({ format: 1, ids: ['0000', '1e23', 'a7f3', 'null', 'true'] })
  })

  it('serializes an empty tombstone set cleanly', () => {
    expect(serializeTombstones([])).toBe('format: 1\nids: []\n')
    const result = validateTombstones('format: 1\nids: []\n', 'tombstones.yaml')
    expect(result.errors).toEqual([])
    expect(result.value).toEqual({ format: 1, ids: [] })
  })

  it('rejects wrong format, unknown keys, invalid IDs and duplicates with exact positions', () => {
    const badFormat = validateTombstones('format: 2\nids: []\n', 'tombstones.yaml')
    expect(badFormat.errors).toMatchObject([{ code: 'invalid-format', path: 'format', line: 1 }])
    expect(badFormat.errors[0]?.col).toBeGreaterThan(0)

    const unknownKey = validateTombstones('format: 1\nids: []\nextra: true\n', 'tombstones.yaml')
    expect(unknownKey.errors).toMatchObject([{ code: 'unknown-field', path: 'extra', line: 3 }])

    const invalidId = validateTombstones('format: 1\nids:\n  - "bad"\n  - "A7F3"\n', 'tombstones.yaml')
    expect(invalidId.errors).toMatchObject([
      { code: 'invalid-id', path: 'ids[0]', line: 3 },
      { code: 'invalid-id', path: 'ids[1]', line: 4 },
    ])

    const duplicate = validateTombstones('format: 1\nids:\n  - "a7f3"\n  - "a7f3"\n', 'tombstones.yaml')
    expect(duplicate.errors).toMatchObject([{ code: 'duplicate-id', path: 'ids[1]', line: 4 }])

    const unquoted = validateTombstones('format: 1\nids:\n  - true\n', 'tombstones.yaml')
    expect(unquoted.errors).toMatchObject([{ code: 'invalid-type', path: 'ids[0]', line: 3 }])
  })

  it('returns empty set when tombstones.yaml is absent and skips redundant writes', () => {
    const root = makeTempBook({})
    try {
      const initial = loadTombstones(root)
      expect(initial.exists).toBe(false)
      expect(initial.errors).toEqual([])
      expect(initial.ids.size).toBe(0)

      expect(saveTombstones(root, ['b19c', 'a7f3'])).toBe(true)
      expect(saveTombstones(root, ['a7f3', 'b19c'])).toBe(false)
      const reloaded = loadTombstones(root)
      expect(reloaded.exists).toBe(true)
      expect(Array.from(reloaded.ids)).toEqual(['a7f3', 'b19c'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('assignBlockIds', () => {
  it('inserts IDs byte-accurately across BOM, CRLF, LF, speakers, containers, spans and trailing spaces', () => {
    const source = [
      '\uFEFF::scene{id=ch01.s01 pov=lux}',
      '',
      '  Первый абзац с {+expanded: вставкой}.',
      '',
      '@lux — Реплика с пробелом в конце. ',
      '',
      '::core',
      'Обязательный блок уже с меткой. ^a7f3',
      '::optional',
      'Вложенный блок',
      'из двух строк.',
      '::end',
      '::end',
      '',
      'Последняя строка без перевода',
    ].join('\r\n')

    const expected = [
      '\uFEFF::scene{id=ch01.s01 pov=lux}',
      '',
      '  Первый абзац с {+expanded: вставкой}. ^0001',
      '',
      '@lux — Реплика с пробелом в конце. ^0002',
      '',
      '::core',
      'Обязательный блок уже с меткой. ^a7f3',
      '::optional',
      'Вложенный блок',
      'из двух строк. ^0003',
      '::end',
      '::end',
      '',
      'Последняя строка без перевода ^0004',
    ].join('\r\n')

    const first = assignBlockIds([{ file: 's01.bmd', source }], {
      nextId: sequenceGenerator(['0001', '0002', '0003', '0004']),
    })
    expect(first.errors).toEqual([])
    expect(first.changed).toBe(true)
    expect(first.addedIds).toEqual(['0001', '0002', '0003', '0004'])
    expect(first.activeIds).toEqual(['0001', '0002', '0003', '0004', 'a7f3'])
    expect(first.files[0]?.source).toBe(expected)

    const second = assignBlockIds([{ file: 's01.bmd', source: expected }], {
      nextId: sequenceGenerator([]),
    })
    expect(second.errors).toEqual([])
    expect(second.changed).toBe(false)
    expect(second.files[0]?.changed).toBe(false)
    expect(second.files[0]?.source).toBe(expected)
    expect(second.addedIds).toEqual([])
    expect(second.removedIds).toEqual([])
  })

  it('uses CSPRNG by default to produce valid unique base36 IDs', () => {
    const source = '::scene{id=ch01.s01}\n\nОдин.\n\nДва.\n\nТри.\n'
    const result = assignBlockIds([{ file: 's01.bmd', source }])
    expect(result.errors).toEqual([])
    expect(result.addedIds).toHaveLength(3)
    expect(new Set(result.addedIds).size).toBe(3)
    for (const id of result.addedIds) expect(isBlockId(id)).toBe(true)
  })

  it('retries when generator emits a tombstoned or already active ID', () => {
    const source = '::scene{id=ch01.s01}\n\nСтарый. ^a7f3\n\nНовый.\n'
    const result = assignBlockIds([{ file: 's01.bmd', source }], {
      tombstones: ['dead'],
      nextId: sequenceGenerator(['dead', 'a7f3', 'b19c']),
    })
    expect(result.errors).toEqual([])
    expect(result.addedIds).toEqual(['b19c'])
    expect(result.files[0]?.source).toContain('Новый. ^b19c\n')
  })

  it('records deleted IDs as tombstones and never reuses them in the same run', () => {
    const source = '::scene{id=ch01.s01}\n\nОставшийся. ^a7f3\n\nНовый абзац.\n'
    const result = assignBlockIds([{ file: 's01.bmd', source }], {
      tombstones: ['0009'],
      previousIds: ['a7f3', 'c0de', 'b19c'],
      nextId: sequenceGenerator(['c0de', '0009', 'd44e']),
    })
    expect(result.errors).toEqual([])
    expect(result.removedIds).toEqual(['b19c', 'c0de'])
    expect(result.tombstones).toEqual(['0009', 'b19c', 'c0de'])
    expect(result.addedIds).toEqual(['d44e'])
    expect(result.files[0]?.source).toContain('Новый абзац. ^d44e\n')
  })

  it('rejects duplicate IDs and existing tombstoned IDs without modifying files', () => {
    const result = assignBlockIds(
      [
        { file: 's01.bmd', source: '::scene{id=ch01.s01}\n\nРаз. ^a7f3\n\nДва. ^dead\n' },
        { file: 's02.bmd', source: '::scene{id=ch01.s02}\n\nТри. ^a7f3\n' },
      ],
      { tombstones: ['dead'] },
    )
    expect(result.changed).toBe(false)
    expect(result.files.every((f) => !f.changed)).toBe(true)
    expect(result.errors.map(formatBlockIdError)).toEqual([
      's01.bmd:5:6: [tombstoned-id] block id ^dead is tombstoned and cannot be reused',
      's02.bmd:3:6: [duplicate-id] duplicate block id ^a7f3, first used at s01.bmd:3:6',
    ])
  })
})

describe('checkReleaseBlockIds', () => {
  it('fails with exact file:line:col on missing, duplicate, malformed and tombstoned IDs', () => {
    const result = checkReleaseBlockIds(
      [
        {
          file: 'ch01/s01.bmd',
          source: ['::scene{id=ch01.s01}', '', 'Без идентификатора.', '', 'С плохим. ^BAD', '', 'Умерший. ^dead', ''].join('\n'),
        },
        {
          file: 'ch01/s02.bmd',
          source: ['::scene{id=ch01.s02}', '', 'Нормальный. ^a7f3', '', 'Дубль. ^a7f3', ''].join('\n'),
        },
      ],
      ['dead'],
    )
    expect(result.errors.map((e) => `${e.pos.file}:${e.pos.line}:${e.pos.col}:${e.code}`)).toEqual([
      'ch01/s01.bmd:3:1:missing-id',
      'ch01/s01.bmd:5:11:malformed-id',
      'ch01/s01.bmd:7:10:tombstoned-id',
      'ch01/s02.bmd:5:8:duplicate-id',
    ])
  })

  it('passes when every paragraph has a unique valid non-tombstoned ID', () => {
    const result = checkReleaseBlockIds(
      [{ file: 'ch01/s01.bmd', source: '::scene{id=ch01.s01}\n\nОдин. ^a7f3\n\nДва. ^b19c\n' }],
      ['dead'],
    )
    expect(result.errors).toEqual([])
    expect(result.activeIds).toEqual(['a7f3', 'b19c'])
  })
})

describe('book ids CLI', () => {
  it('assigns IDs, excludes notes/, is idempotent and enforces --check', () => {
    const root = makeTempBook({
      'parts/01/ch01/s01.bmd': '::scene{id=ch01.s01}\n\nПривет, мир.\n\nСуществующий. ^a7f3\n',
      'notes/draft.bmd': '::scene{id=notes.s01}\n\nЧерновик без id. ^a7f3\n\nЕщё абзац.\n',
    })
    try {
      expect(runCli([root, '--check']).status).toBe(1)

      const first = runCli([root])
      expect(first.status).toBe(0)
      const assigned = readFileSync(join(root, 'parts/01/ch01/s01.bmd'), 'utf8')
      expect(assigned).toMatch(/^::scene\{id=ch01\.s01\}\n\nПривет, мир\. \^[0-9a-z]{4}\n\nСуществующий\. \^a7f3\n$/)
      expect(readFileSync(join(root, 'notes/draft.bmd'), 'utf8')).toBe(
        '::scene{id=notes.s01}\n\nЧерновик без id. ^a7f3\n\nЕщё абзац.\n',
      )

      const second = runCli([root])
      expect(second.status).toBe(0)
      expect(readFileSync(join(root, 'parts/01/ch01/s01.bmd'), 'utf8')).toBe(assigned)
      expect(runCli([root, '--check']).status).toBe(0)

      saveTombstones(root, ['a7f3'])
      const failed = runCli([root, '--check'])
      expect(failed.status).toBe(1)
      expect(failed.stderr).toContain('parts/01/ch01/s01.bmd:5:15: [tombstoned-id]')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
