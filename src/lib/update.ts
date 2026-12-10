import { useSyncExternalStore } from 'react'

/** A new version of the app has been downloaded and is waiting. The host chooses when to switch, never mid-game. */
let waiting: ServiceWorker | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => waiting !== null,
  )
}

/** True once a NEW version has taken control of this page's tab (another tab tapped Update, or this one did). This page is then running old files against the new version. */
let takenOver = false

/** Switch to the new version now (reloads the page once it takes over). Data is already saved on the device. */
export function applyUpdate() {
  if (!waiting) return
  // Another tab updated first: the new version is already in control, so there is nothing to wait for. (Waiting for a "controllerchange" that has already happened left the
  // banner on for ever and Update did nothing.)
  if (takenOver || waiting.state === 'activated' || waiting.state === 'redundant') { window.location.reload(); return }
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
  waiting.postMessage('skip-waiting')
}

export function watchForUpdates(reg: ServiceWorkerRegistration) {
  // A change of controller that happens AFTER an update was offered is a new version taking over (this tab or another one asked for it). This tab is NOT reloaded by it: it may
  // hold a half-filled Setup screen or an open score box, which a reload would throw away. It only remembers it, so that its own Update button reloads at once. A change that
  // happens with no update on offer is the very first install claiming this page, which changes nothing the page is running.
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (waiting) takenOver = true })
  const track = (w: ServiceWorker | null) => {
    if (!w) return
    const check = () => {
      // A worker in "installed" state while another one controls the page means an update is waiting.
      if (w.state === 'installed' && navigator.serviceWorker.controller) {
        waiting = w
        emit()
      }
    }
    check()
    w.addEventListener('statechange', check)
  }
  track(reg.waiting)
  reg.addEventListener('updatefound', () => track(reg.installing))
  // Look for a new version when the app comes back to the foreground, and every 30 minutes while open.
  const poll = () => void reg.update().catch(() => {})
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && poll())
  setInterval(poll, 30 * 60 * 1000)
}
