import { createIndexedDbStorage, createWebAudioSession, createWebHaptics } from '@gbe/platform'
import { mountReaderApp } from './app.ts'
import { activateWebLibrary } from './activation.ts'
import { createWebAudioSource } from './web-audio.ts'
import { registerWebShell } from './web-shell.ts'

declare global {
  interface ImportMeta {
    readonly env: { readonly PROD: boolean }
  }
}

export function mountPwaApp(root: HTMLElement) {
  const onShellStatus = import.meta.env.PROD ? registerWebShell() : null
  return mountReaderApp(root, async () => ({
    ...(onShellStatus ? { onShellStatus } : {}),
    ...await activateWebLibrary(root),
    ...createWebAudioSource(),
    storage: createIndexedDbStorage(),
    audioSession: createWebAudioSession(),
    haptics: createWebHaptics(),
    runtimeLabel: 'pwa-web',
  }))
}

const root = document.getElementById('app')
if (root !== null) {
  void mountPwaApp(root)
}
