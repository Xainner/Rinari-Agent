// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addressToUrl, CHAT_KEY, recentTitle, recentUrl, useBrowserPrefs } from './browserPrefs'

beforeEach(() => {
  window.localStorage.clear()
  useBrowserPrefs.setState({ engine: 'duckduckgo', recent: {}, pinned: {} })
})

describe('addressToUrl (plan 0.4.0 #46)', () => {
  it('opens an address and searches a text, with DuckDuckGo by default', () => {
    expect(addressToUrl('example.com', 'duckduckgo')).toBe('https://example.com')
    expect(addressToUrl('example.com/a?b=1', 'duckduckgo')).toBe('https://example.com/a?b=1')
    expect(addressToUrl('https://a.example', 'duckduckgo')).toBe('https://a.example')
    expect(addressToUrl('localhost:5173', 'duckduckgo')).toBe('http://localhost:5173')
    expect(addressToUrl('127.0.0.1:8000/x', 'duckduckgo')).toBe('http://127.0.0.1:8000/x')
    expect(addressToUrl('cómo hacer pan', 'duckduckgo')).toBe('https://duckduckgo.com/?q=c%C3%B3mo%20hacer%20pan')
    expect(addressToUrl('rinari', 'google')).toBe('https://www.google.com/search?q=rinari')
    expect(addressToUrl('   ', 'duckduckgo')).toBe('')
  })
})

describe('recent and pinned places, per project', () => {
  it('keeps the latest visits first, without duplicates, and only web pages', () => {
    const { recordVisit } = useBrowserPrefs.getState()
    recordVisit('p1', { url: 'https://a.example/', title: 'A' })
    recordVisit('p1', { url: 'https://b.example/', title: 'B' })
    recordVisit('p1', { url: 'https://a.example/', title: 'A2' })
    recordVisit('p1', { url: 'about:blank' })
    recordVisit(CHAT_KEY, { url: 'https://c.example/' })
    const state = useBrowserPrefs.getState()
    expect(state.recent.p1.map((place) => [place.url, place.title])).toEqual([
      ['https://a.example/', 'A2'],
      ['https://b.example/', 'B'],
    ])
    expect(state.recent[CHAT_KEY].map((place) => place.url)).toEqual(['https://c.example/'])
    // Se guarda: la página de inicio lo encuentra al volver.
    expect(window.localStorage.getItem('rinari.browser.v1')).toContain('https://b.example/')
  })

  it('pins and unpins a page', () => {
    const { togglePin } = useBrowserPrefs.getState()
    togglePin('p1', { url: 'https://a.example/', title: 'A' })
    expect(useBrowserPrefs.getState().isPinned('p1', 'https://a.example/')).toBe(true)
    expect(useBrowserPrefs.getState().isPinned('p2', 'https://a.example/')).toBe(false)
    togglePin('p1', { url: 'https://a.example/' })
    expect(useBrowserPrefs.getState().isPinned('p1', 'https://a.example/')).toBe(false)
  })
})

describe('what the recents keep of a page', () => {
  it('a sign-in code, a token or a fragment with parameters is not kept', () => {
    useBrowserPrefs.getState().recordVisit('p1', { url: 'https://login.example.com/callback?code=SECRETO&state=x#access_token=abc', title: 'Entrar' })
    useBrowserPrefs.getState().recordVisit('p1', { url: 'https://login.example.com/callback?code=OTRO', title: 'Entrar' })
    expect(useBrowserPrefs.getState().recent.p1.map((place) => place.url)).toEqual(['https://login.example.com/callback'])
    const stored = window.localStorage.getItem('rinari.browser.v1') ?? ''
    expect(stored).not.toMatch(/SECRETO|OTRO|access_token|code=/)
  })

  it('two pages that differ only by the rest of the address stay two, and each opens its own', () => {
    useBrowserPrefs.getState().recordVisit('p1', { url: 'https://video.example.com/watch?v=aaa', title: 'Video A' })
    useBrowserPrefs.getState().recordVisit('p1', { url: 'https://video.example.com/watch?v=bbb&t=42', title: 'Video B' })
    useBrowserPrefs.getState().recordVisit('p1', { url: 'https://docs.example.com/guia#parte-2', title: 'Guía' })
    expect(useBrowserPrefs.getState().recent.p1.map((place) => place.url)).toEqual([
      'https://docs.example.com/guia#parte-2',
      'https://video.example.com/watch?v=bbb&t=42',
      'https://video.example.com/watch?v=aaa',
    ])
  })

  it('what looks like a secret goes by a general rule: its name, or a long random value', () => {
    expect(recentUrl('https://a.example/p?id=7&access_token=x&X-Amz-Signature=y&apiKey=z&sessionid=s&q=pan')).toBe('https://a.example/p?id=7&q=pan')
    expect(recentUrl('https://a.example/p?ref=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123&page=2')).toBe('https://a.example/p?page=2')
    // Words that only contain one of them stay: author, keyword, zipcode, statement.
    expect(recentUrl('https://a.example/p?author=ana&keyword=pan&zipcode=10101&statement=1')).toBe('https://a.example/p?author=ana&keyword=pan&zipcode=10101&statement=1')
    expect(recentUrl('https://a.example/#/inbox')).toBe('https://a.example/#/inbox')
    // Nothing to drop: the address stays exactly as it came.
    expect(recentUrl('https://a.example/p?pagina')).toBe('https://a.example/p?pagina')
    expect(recentUrl('https://a.example/p?q=pan%20dulce')).toBe('https://a.example/p?q=pan%20dulce')
    expect(recentUrl('https://a.example/cb#state=1&code=2')).toBe('https://a.example/cb')
  })

  it('a page without a title shows its address: the title is cleaned the same way', () => {
    useBrowserPrefs.getState().recordVisit('p1', { url: 'http://localhost:1455/auth/callback?code=ac_SECRET123&state=xyz', title: 'localhost:1455/auth/callback?code=ac_SECRET123&state=xyz' })
    expect(useBrowserPrefs.getState().recent.p1[0]).toMatchObject({ url: 'http://localhost:1455/auth/callback', title: 'localhost:1455/auth/callback' })
    expect(window.localStorage.getItem('rinari.browser.v1') ?? '').not.toMatch(/SECRET123|state=/)
    expect(recentTitle('https://login.example.com/cb?token=abc&lang=es')).toBe('https://login.example.com/cb?lang=es')
    // A title that is not an address, or has nothing to clean, stays as it is.
    expect(recentTitle('¿Qué hay de nuevo? · Blog')).toBe('¿Qué hay de nuevo? · Blog')
    expect(recentTitle('Search?q=Pan')).toBe('Search?q=Pan')
    expect(recentTitle('Video A - YouTube')).toBe('Video A - YouTube')
  })

  it('cleans what an older version saved whole, on load, and writes it back clean', async () => {
    window.localStorage.setItem('rinari.browser.v1', JSON.stringify({
      engine: 'google',
      recent: {
        p1: [
          { url: 'https://auth.example.com/cb?code=VIEJO', title: 'Auth', at: 3 },
          { url: 'https://auth.example.com/cb?code=OTRO', title: 'Auth', at: 2 },
          { url: 'https://docs.example.com/guia#parte-2', title: 'Guía', at: 1 },
          { url: 'https://login.example.com/cb', title: 'login.example.com/cb?code=TITULO', at: 1 },
          { url: 'about:blank', title: '', at: 0 },
        ],
      },
      pinned: { p1: [{ url: 'https://docs.example.com/guia?v=2', title: 'Guía', at: 1 }] },
    }))
    vi.resetModules()
    const { useBrowserPrefs: fresh } = await import('./browserPrefs')
    expect(fresh.getState().engine).toBe('google')
    expect(fresh.getState().recent.p1.map((place) => place.url)).toEqual(['https://auth.example.com/cb', 'https://docs.example.com/guia#parte-2', 'https://login.example.com/cb'])
    expect(fresh.getState().recent.p1[2].title).toBe('login.example.com/cb')
    // Pinned places are the owner's choice: kept as pinned.
    expect(fresh.getState().pinned.p1[0].url).toBe('https://docs.example.com/guia?v=2')
    const stored = window.localStorage.getItem('rinari.browser.v1') ?? ''
    expect(stored).not.toMatch(/VIEJO|OTRO|TITULO/)
  })
})
