import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validateStore } from '../src/index.ts'

const SOURCE = readFileSync(new URL('../../../book/store.yaml', import.meta.url), 'utf8')
const codes = (source: string) => validateStore(source).errors.map(error => error.code)

describe('validateStore', () => {
  it('accepts the store of the repository', () => {
    const { value, errors } = validateStore(SOURCE)
    expect(errors).toEqual([])
    expect(value?.books.length).toBeGreaterThan(0)
    for (const { books } of value?.series ?? []) {
      for (const slug of books) expect(value?.books.some(book => book.slug === slug)).toBe(true)
    }
  })

  it('reports wrong slugs, duplicates, prices, bindings, discounts and unknown books', () => {
    expect(codes(SOURCE.replace('slug: post-office', 'slug: Post/Office'))).toContain('invalid-id')
    expect(codes(SOURCE.replace('slug: post-office', 'slug: first-page'))).toContain('duplicate-id')
    expect(codes(SOURCE.replace('price: 240', 'price: -1'))).toContain('invalid-value')
    expect(codes(SOURCE.replace('binding: band', 'binding: gold'))).toContain('invalid-value')
    expect(codes(SOURCE.replace('discount: 15', 'discount: 100'))).toContain('invalid-value')
    expect(codes(SOURCE.replace('[post-office,', '[missing-book,'))).toContain('missing-reference')
    expect(codes(SOURCE.replace('currency:', 'coin:'))).toEqual(expect.arrayContaining(['unknown-field', 'missing-field']))
    expect(validateStore('[]').value).toBeNull()
  })
})
