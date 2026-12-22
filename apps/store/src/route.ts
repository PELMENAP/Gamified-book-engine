import { STORE_SLUG_PATTERN } from '@gbe/format'

export type Route =
  | { view: 'showcase' | 'shelf' | 'profile' }
  | { view: 'book' | 'read'; slug: string }

export function parseRoute(search: string): Route {
  const query = new URLSearchParams(search)
  for (const view of ['read', 'book'] as const) {
    const slug = query.get(view)
    if (slug !== null && STORE_SLUG_PATTERN.test(slug)) return { view, slug }
  }
  const view = query.get('view')
  return { view: view === 'shelf' || view === 'profile' ? view : 'showcase' }
}

export function routeHref(route: Route): string {
  if ('slug' in route) return `/?${route.view}=${route.slug}`
  return route.view === 'showcase' ? '/' : `/?view=${route.view}`
}
