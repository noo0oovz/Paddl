const CACHE = 'paddl-__BUILD__'
// The built files (filled in by the build; empty when running from source).
const PRECACHE = '__PRECACHE__'

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) =>
        // cache: 'reload' = ask the network, not the browser's own copy (see the note above)
        Promise.all(['./', './manifest.webmanifest', './icon-192.png'].map((u) => c.add(new Request(u, { cache: 'reload' })))).then(() =>
          // best effort: a file that fails to download must never stop the app from installing
          Promise.allSettled([].concat(PRECACHE).filter((u) => u.startsWith('./')).map((u) => c.add(new Request(u, { cache: 'reload' })))),
        ),
      )
      // First visit: nothing is running yet, so there is nothing to interrupt, so start working straight away
      // (this is what makes the app available offline). An update waits for the host instead (see 'message').
      .then(() => (self.registration.active ? undefined : self.skipWaiting())),
  )
})

// The app asks the waiting worker to take over only when the host chooses to reload.
self.addEventListener('message', (e) => {
  if (e.data === 'skip-waiting') self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return
  // Copy a good response into the cache. The copy MUST be taken before the response is handed to the page: once the page
  // starts reading the body, cloning it fails, and (as this used to be written) every put silently failed, so the
  // JavaScript and CSS were never stored for offline use. Only successful responses are kept, so a 404 page from a
  // mistyped address can never replace the app. waitUntil keeps the worker alive until the write has finished.
  const keep = (key, res) => {
    if (!res || !res.ok) return
    const copy = res.clone()
    e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {}))
  }
  if (req.mode === 'navigate') {
    const saved = () => caches.match('./', { ignoreVary: true })
    // The answer from the network, checked: only the app counts. A venue wifi login page also answers 200, so a 200 without the app in it is neither kept NOR shown while the saved
    // app exists (the host could not reach the night in progress until they signed in to the wifi). Resolves to null when there is nothing usable (offline, or not the app).
    // `late` turns true when the saved app has already been shown because the network was too slow. A page that arrives after that is NOT written over the saved one: the host is
    // looking at the OLD app and its hashed files, and replacing './' with the new index.html would split the saved page from the files it refers to (offline, it could then ask for
    // files that were never saved). The next visit gets the new version in the ordinary way.
    let late = false
    const fromNetwork = fetch(req).then(async (res) => {
      if (!res || !res.ok) return res || null
      const text = await res.clone().text().catch(() => '')
      if (text.includes('id="root"')) { if (!late) keep('./', res); return res }
      return (await saved()) ?? res
    }).catch(() => null)
    // Wifi that is connected but has no internet never answers: the page used to stay blank until the browser gave up. After 4 seconds the saved app is shown instead. With nothing
    // saved yet (the very first visit) there is no fallback, so the network is simply waited for.
    const timeout = new Promise((resolve) => setTimeout(() => resolve('timeout'), 4000))
    e.respondWith(
      Promise.race([fromNetwork, timeout]).then(async (r) => {
        if (r === 'timeout') {
          const s = await saved()
          if (s) { late = true; return s }
          return (await fromNetwork) ?? Response.error() // nothing saved yet (first visit): the network is all there is
        }
        if (r) return r
        return (await saved()) ?? Response.error() // offline
      }),
    )
    e.waitUntil(fromNetwork)
    return
  }
  e.respondWith(
    caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => { keep(req, res); return res })),
  )
})
