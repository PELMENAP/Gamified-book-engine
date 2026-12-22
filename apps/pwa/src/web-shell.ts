const UNAVAILABLE = 'Браузер не подготовил запуск без сети. Сохраните копию прогресса и попробуйте открыть книгу при подключении к интернету.'
const INSTALLING = 'Подготавливаем читалку для запуска без сети.'
const WAITING = 'Доступно обновление читалки. Закройте все окна книги и откройте её снова, когда будет удобно.'
const READY = 'Читалка установлена для запуска без сети. Браузер может очистить локальные данные.'

export function registerWebShell() {
  const workers = navigator.serviceWorker
  const registration = workers ? workers.register('/sw.js').catch(() => null) : Promise.resolve(null)
  return (notify: (message: string) => void): (() => void) => {
    const controller = new AbortController()
    const { signal } = controller
    let previous = ''
    const communicate = (message: string) => {
      if (signal.aborted || previous === message) return
      previous = message
      notify(message)
    }
    communicate(INSTALLING)
    void registration.then(entry => {
      if (signal.aborted) return
      if (!entry || !workers) {
        communicate(UNAVAILABLE)
        return
      }
      const watched = new WeakSet<ServiceWorker>()
      function observe(worker: ServiceWorker | null) {
        if (!worker || watched.has(worker)) return
        watched.add(worker)
        worker.addEventListener('statechange', update, { signal })
      }
      function update() {
        if (!entry || signal.aborted) return
        observe(entry.installing)
        observe(entry.waiting)
        observe(entry.active)
        if (entry.waiting && entry.active) communicate(WAITING)
        else if (entry.active?.state === 'activated' && workers.controller) communicate(READY)
        else if (entry.installing || entry.waiting || entry.active) communicate(INSTALLING)
        else communicate(UNAVAILABLE)
      }
      entry.addEventListener('updatefound', update, { signal })
      workers.addEventListener('controllerchange', update, { signal })
      window.addEventListener('pageshow', update, { signal })
      update()
    })
    return () => controller.abort()
  }
}
