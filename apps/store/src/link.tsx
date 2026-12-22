import type { ComponentChildren } from 'preact'
import { routeHref, type Route } from './route.ts'

export const NAVIGATE = 'gbs-navigate'

export function navigate(route: Route): void {
  history.pushState(null, '', routeHref(route))
  window.dispatchEvent(new Event(NAVIGATE))
}

export function Link({ to, className, label, current = false, children }: {
  to: Route
  className: string
  label?: string
  current?: boolean
  children: ComponentChildren
}) {
  return (
    <a
      class={className} href={routeHref(to)} {...(label ? { 'aria-label': label } : {})} {...(current ? { 'aria-current': 'page' } : {})}
      onClick={(event: MouseEvent) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigate(to)
      }}
    >
      {children}
    </a>
  )
}
