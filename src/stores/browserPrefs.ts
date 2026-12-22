import { create } from 'zustand'

/**
 * El navegador de Rinari (plan 0.4.0 #46): con qué buscador se busca un texto
 * escrito en la barra, y los sitios recientes y fijados de cada proyecto que
 * enseña la página de inicio. Todo local: la página de inicio no carga nada
 * de internet por sí sola.
 */

export type SearchEngine = 'duckduckgo' | 'google' | 'bing' | 'brave'

export const SEARCH_ENGINES: Record<SearchEngine, { label: string; url: string }> = {
  duckduckgo: { label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  google: { label: 'Google', url: 'https://www.google.com/search?q=' },
  bing: { label: 'Bing', url: 'https://www.bing.com/search?q=' },
  brave: { label: 'Brave Search', url: 'https://search.brave.com/search?q=' },
}

export interface BrowserPlace {
  url: string
  title: string
  /** Cuándo se visitó o se fijó, en ms. */
  at: number
}

const KEY = 'rinari.browser.v1'
const MAX_RECENT = 12
const MAX_PINNED = 24
/** Las conversaciones sin proyecto comparten esta clave. */
export const CHAT_KEY = '__chat__'

interface Stored {
  engine: SearchEngine
  recent: Record<string, BrowserPlace[]>
  pinned: Record<string, BrowserPlace[]>
}

/** Palabras que, en el nombre de un parámetro, dicen que lleva un secreto. */
const SECRET_WORDS = new Set([
  'code', 'token', 'key', 'apikey', 'secret', 'signature', 'sig', 'session', 'sid', 'state', 'auth', 'oauth',
  'password', 'passwd', 'pass', 'pwd', 'otp', 'ticket', 'jwt', 'nonce', 'verifier', 'credential', 'credentials',
  'assertion', 'hmac', 'bearer',
])
/** Las mismas, dentro de un nombre pegado («sessionid», «authorization»). */
const SECRET_PARTS = ['token', 'secret', 'password', 'passwd', 'signature', 'session', 'sessid', 'credential', 'authorization', 'apikey', 'saml', 'jwt']

/** Un parámetro cuyo nombre dice que lleva un secreto: `code`, `access_token`, `X-Amz-Signature`… */
function secretName(name: string): boolean {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  if (words.some((word) => SECRET_WORDS.has(word))) return true
  const joined = words.join('')
  return SECRET_PARTS.some((part) => joined.includes(part))
}

/** Un valor largo y con pinta de aleatorio (un token, una firma), aunque el nombre no lo diga. */
function randomLooking(value: string): boolean {
  return value.length >= 32 && /^[A-Za-z0-9._~+/=-]+$/.test(value) && /[A-Za-z]/.test(value) && /\d/.test(value)
}

const secretParam = ([name, value]: [string, string]) => secretName(name) || randomLooking(value)
/** Un fragmento con parámetros (`#access_token=…`): se quita entero. */
const fragmentWithParams = (hash: string) => hash.includes('=')

/**
 * Lo que se guarda de una visita: la dirección sin lo que parece un secreto
 * (un código de inicio de sesión, un token, una firma) ni un fragmento con
 * parámetros. Lo demás de la consulta se queda: dos páginas que solo se
 * distinguen por ella siguen siendo dos. Regla general, sin casos por sitio.
 * `null` si no es una página web.
 */
export function recentUrl(url: string): string | null {
  if (!rememberable(url)) return null
  try {
    const parsed = new URL(url)
    const params = [...parsed.searchParams]
    const kept = params.filter((param) => !secretParam(param))
    // Sin nada que quitar, la consulta queda como vino: volver a escribirla
    // cambia «?pagina» por «?pagina=» y «%20» por «+», y hay sitios que los distinguen.
    const query = kept.length === params.length ? parsed.search : kept.length > 0 ? `?${new URLSearchParams(kept)}` : ''
    const hash = fragmentWithParams(parsed.hash) ? '' : parsed.hash
    return `${parsed.origin}${parsed.pathname}${query}${hash}`
  } catch {
    return null
  }
}

/**
 * El título de una visita. Una página sin título enseña su dirección, a veces
 * con el código de inicio de sesión: si el título es una dirección con algo
 * que se quitaría de ella, se limpia igual. Cualquier otro título queda tal cual.
 */
export function recentTitle(title: string): string {
  const text = title.trim()
  if (!/[?#]/.test(text) || /\s/.test(text)) return title
  const scheme = /^https?:\/\//i.exec(text)?.[0] ?? null
  try {
    const parsed = new URL(scheme ? text : `https://${text}`)
    if (![...parsed.searchParams].some(secretParam) && !fragmentWithParams(parsed.hash)) return title
    const cleaned = recentUrl(parsed.href)
    if (!cleaned) return title
    return scheme ? cleaned : cleaned.replace(/^https:\/\//, '')
  } catch {
    return title
  }
}

/** Los recientes guardados por una versión anterior, limpios y sin repetidos. */
function cleanRecent(value: unknown): Record<string, BrowserPlace[]> {
  if (!value || typeof value !== 'object') return {}
  const out: Record<string, BrowserPlace[]> = {}
  for (const [projectKey, list] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    const places: BrowserPlace[] = []
    for (const item of list) {
      const place = item as Partial<BrowserPlace> | null
      const url = typeof place?.url === 'string' ? recentUrl(place.url) : null
      if (!url || places.some((kept) => kept.url === url)) continue
      places.push({ url, title: typeof place?.title === 'string' ? recentTitle(place.title) : '', at: typeof place?.at === 'number' ? place.at : 0 })
    }
    if (places.length > 0) out[projectKey] = places.slice(0, MAX_RECENT)
  }
  return out
}

function load(): Stored {
  const empty: Stored = { engine: 'duckduckgo', recent: {}, pinned: {} }
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return empty
    const parsed = JSON.parse(raw) as Partial<Stored>
    const loaded: Stored = {
      engine: parsed.engine && parsed.engine in SEARCH_ENGINES ? parsed.engine : 'duckduckgo',
      recent: cleanRecent(parsed.recent),
      pinned: parsed.pinned && typeof parsed.pinned === 'object' ? parsed.pinned : {},
    }
    // Lo que una versión anterior guardó entero no se queda en el disco.
    if (JSON.stringify(loaded.recent) !== JSON.stringify(parsed.recent ?? {})) save(loaded)
    return loaded
  } catch {
    return empty
  }
}

function save(state: Stored): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ engine: state.engine, recent: state.recent, pinned: state.pinned }))
  } catch {
    // Sin almacenamiento: dura lo que la ventana.
  }
}

/** Solo lo que se puede volver a abrir: páginas web, no `about:` ni archivos internos. */
export function rememberable(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

interface BrowserPrefsState extends Stored {
  setEngine(engine: SearchEngine): void
  recordVisit(projectKey: string, place: { url: string; title?: string }): void
  togglePin(projectKey: string, place: { url: string; title?: string }): void
  isPinned(projectKey: string, url: string): boolean
}

export const useBrowserPrefs = create<BrowserPrefsState>((set, get) => ({
  ...(typeof window === 'undefined' ? { engine: 'duckduckgo', recent: {}, pinned: {} } : load()),
  setEngine: (engine) => {
    set({ engine })
    save(get())
  },
  recordVisit: (projectKey, place) => {
    const url = recentUrl(place.url)
    if (!url) return
    const list = get().recent[projectKey] ?? []
    const previous = list.find((item) => item.url === url)
    const entry: BrowserPlace = { url, title: (place.title ? recentTitle(place.title) : '') || previous?.title || '', at: Date.now() }
    if (previous && previous.title === entry.title && list[0]?.url === url) return
    const next = [entry, ...list.filter((item) => item.url !== url)].slice(0, MAX_RECENT)
    set({ recent: { ...get().recent, [projectKey]: next } })
    save(get())
  },
  togglePin: (projectKey, place) => {
    if (!rememberable(place.url)) return
    const list = get().pinned[projectKey] ?? []
    const next = list.some((item) => item.url === place.url)
      ? list.filter((item) => item.url !== place.url)
      : [...list, { url: place.url, title: place.title ?? '', at: Date.now() }].slice(-MAX_PINNED)
    set({ pinned: { ...get().pinned, [projectKey]: next } })
    save(get())
  },
  isPinned: (projectKey, url) => (get().pinned[projectKey] ?? []).some((item) => item.url === url),
}))

/**
 * Lo escrito en la barra: una dirección se abre (con `https://`, o `http://`
 * para localhost), y un texto se busca con el buscador elegido.
 */
export function addressToUrl(text: string, engine: SearchEngine): string {
  const value = text.trim()
  if (!value) return ''
  if (/^(https?:\/\/|about:)/i.test(value)) return value
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(value)) return `http://${value}`
  const looksLikeHost = !/\s/.test(value) && /^[^/?#]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(value)
  if (looksLikeHost) return `https://${value}`
  return `${SEARCH_ENGINES[engine].url}${encodeURIComponent(value)}`
}
