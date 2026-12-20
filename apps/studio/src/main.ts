import { h, render } from 'preact'
import { StudioApp } from './studio-app.tsx'

const root = document.getElementById('app')
if (root !== null) {
  render(h(StudioApp, null), root)
}
