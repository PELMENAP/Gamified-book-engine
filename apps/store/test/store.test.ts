import { describe, expect, it } from 'vitest'
import { BOOKS, count, money, signedMoney } from '../src/format.ts'
import { parseRoute, routeHref, type Route } from '../src/route.ts'

describe('store routes', () => {
  it('round-trips every view', () => {
    const routes: Route[] = [
      { view: 'showcase' }, { view: 'shelf' }, { view: 'profile' }, { view: 'book', slug: 'a-1' }, { view: 'read', slug: 'a-1' },
    ]
    for (const route of routes) expect(parseRoute(routeHref(route).slice(1))).toEqual(route)
  })

  it('shows the storefront for an unknown view or an unsafe slug', () => {
    for (const search of ['', '?view=admin', '?book=../packs', '?read=', '?read=A']) {
      expect(parseRoute(search)).toEqual({ view: 'showcase' })
    }
  })
})

describe('store text', () => {
  it('agrees nouns with numbers and signs amounts', () => {
    expect([1, 3, 5, 11, 21].map(value => count(value, BOOKS))).toEqual(
      ['1\u00a0книга', '3\u00a0книги', '5\u00a0книг', '11\u00a0книг', '21\u00a0книга'])
    expect(money(120, '₽')).toBe('120\u00a0₽')
    expect([signedMoney(5, '₽'), signedMoney(-5, '₽'), signedMoney(0, '₽')]).toEqual(['+5\u00a0₽', '−5\u00a0₽', '0\u00a0₽'])
  })
})
