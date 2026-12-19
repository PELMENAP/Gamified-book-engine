import { mountPwaApp } from './app.ts'

const root = document.getElementById('app')
if (root !== null) {
  void mountPwaApp(root)
}
