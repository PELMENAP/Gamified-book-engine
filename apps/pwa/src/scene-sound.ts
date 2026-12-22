import type { AudioEngine, PulseController } from '@gbe/audio'
import type { CompiledChapter } from '@gbe/format'

interface SceneSound {
  chapter: CompiledChapter
  audio: AudioEngine
  pulse: PulseController
  buses: ReadonlySet<string>
  host: HTMLElement
  onTrackChange?: ((listener: (track: string, available: boolean) => void) => () => void) | undefined
}

export function mountSceneSound({ chapter, audio, pulse, buses, host, onTrackChange }: SceneSound) {
  let sceneIndex = -1
  let mood: string | null = null
  let ambience: string | null = null
  const pulseStarts = new Uint8Array(chapter.blocks.length)
  for (const cue of chapter.cues) {
    if (cue.kind === 'pulse') pulseStarts[cue.block] = 1
  }

  const caption = document.createElement('span')
  caption.className = 'gbe-sound-caption'
  caption.setAttribute('role', 'status')
  caption.setAttribute('aria-atomic', 'true')
  caption.setAttribute('data-gbe-annotation', 'sound')
  caption.hidden = true
  host.prepend(caption)

  const unsubscribe = onTrackChange?.((track, available) => {
    audio.invalidateTrack(track)
    if (!available) return
    if (track === mood) void audio.applyCue('mood', track)
    if (track === ambience) void audio.applyCue('ambience', track)
  })

  function select(index: number) {
    if (sceneIndex === index) return
    sceneIndex = index
    const scene = chapter.scenes[index]
    const nextMood = scene && buses.has('music') ? chapter.strings[scene.mood] || null : null
    const nextAmbience = scene?.ambience !== undefined && buses.has('ambience')
      ? chapter.strings[scene.ambience] || null : null
    const labels: string[] = []
    if (nextAmbience) labels.push(ambience && ambience !== nextAmbience ? 'Смена фона' : 'Звуковой фон')
    if (nextMood) labels.push(mood && mood !== nextMood ? 'Смена музыкальной темы' : 'Музыкальная тема')
    mood = nextMood
    ambience = nextAmbience
    void audio.applyCue('mood', mood)
    void audio.applyCue('ambience', ambience)
    pulse.clear()
    if (scene && buses.has('pulse') && pulseStarts[scene.firstBlock]) {
      labels.push('Пульс сцены')
      if (audio.isBusEnabled('pulse') && !audio.isInterrupted()) pulse.trigger()
    }
    caption.hidden = labels.length === 0
    caption.replaceChildren(document.createTextNode(labels.join(' · ')))
  }

  return {
    select,
    dispose() {
      unsubscribe?.()
      caption.remove()
      pulse.clear()
      void audio.applyCue('mood', null)
      void audio.applyCue('ambience', null)
    },
  }
}
