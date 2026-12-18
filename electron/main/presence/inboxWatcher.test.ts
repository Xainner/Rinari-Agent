import { describe, expect, it } from 'vitest'

import { InboxWatcher, unreadCount, type BrowserInbox, type InboxHome, type InboxWatcherDeps, type WatchedPage } from './inboxWatcher'

class FakePage implements WatchedPage {
  private listeners = new Set<(title: string) => void>()
  gone = false

  constructor(
    readonly targetId: string,
    private address: string,
    private current = '',
  ) {}

  url(): string {
    return this.address
  }

  title(): string {
    return this.current
  }

  onTitle(listener: (title: string) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  destroyed(): boolean {
    return this.gone
  }

  setTitle(title: string): void {
    this.current = title
    for (const listener of this.listeners) listener(title)
  }

  listening(): number {
    return this.listeners.size
  }
}

/** Presencia en este equipo y en un servidor: dos conversaciones distintas. */
const HERE: InboxHome = { engine: 'local', sessionId: 'ses_presence' }
const SERVER: InboxHome = { engine: 'srv-1', sessionId: 'ses_on_server' }

const key = (home: InboxHome) => `${home.engine}/${home.sessionId}`

function harness(initial: { inboxes: BrowserInbox[]; pages?: FakePage[]; enabled?: boolean; home?: InboxHome }) {
  const state = { enabled: initial.enabled ?? true, inboxes: initial.inboxes, home: initial.home ?? HERE }
  // Las pestañas de cada navegador de este equipo: el de su conversación aquí
  // o el que guarda para ella cuando vive en un servidor.
  const browsers = new Map<string, FakePage[]>([[key(state.home), [...(initial.pages ?? [])]]])
  const tabsOf = (home: InboxHome) => {
    const known = browsers.get(key(home))
    if (known) return known
    const made: FakePage[] = []
    browsers.set(key(home), made)
    return made
  }
  const signals: Array<{ engine: string; inboxId: string; count: number; baseline: boolean }> = []
  const opened: Array<{ where: string; url: string }> = []
  const closed: Array<{ where: string; targetIds: string[] }> = []
  const watched: string[] = []
  const log: string[] = []
  let next = 1
  const deps: InboxWatcherDeps = {
    presence: async () => (state.enabled ? { ...state.home, inboxes: state.inboxes } : null),
    pages: async (home) => tabsOf(home).filter((page) => !page.gone),
    open: async (home, url) => {
      opened.push({ where: key(home), url })
      log.push(`open ${key(home)}`)
      const page = new FakePage(`t${next++}`, url, '')
      tabsOf(home).push(page)
      return page
    },
    watch: (_home, page) => {
      watched.push(page.targetId)
    },
    close: async (home, targetIds) => {
      closed.push({ where: key(home), targetIds })
      log.push(`close ${key(home)}`)
      for (const page of tabsOf(home)) if (targetIds.includes(page.targetId)) page.gone = true
    },
    signal: async (home, inboxId, count, _title, baseline) => {
      signals.push({ engine: home.engine, inboxId, count, baseline })
    },
  }
  const pages = tabsOf(state.home)
  return { watcher: new InboxWatcher(deps), state, pages, tabsOf, signals, opened, closed, watched, log }
}

const CHAT: BrowserInbox = { id: 'inb_chat', name: 'Chat web', url: 'https://chat.example.com/' }
const MAIL: BrowserInbox = { id: 'inb_mail', name: 'Mail', url: 'https://mail.example.org/inbox' }

describe('unreadCount', () => {
  it('reads the counter a web messenger puts in its title', () => {
    expect(unreadCount('(3) Chat web')).toBe(3)
    expect(unreadCount('Inbox (12) - mail')).toBe(12)
    expect(unreadCount('(99+) Community')).toBe(99)
    expect(unreadCount('Chat web')).toBe(0)
    expect(unreadCount('')).toBe(0)
  })
})

describe('InboxWatcher', () => {
  it('opens one tab per inbox and starts from what is already unread', async () => {
    const h = harness({ inboxes: [CHAT, MAIL] })
    await h.watcher.sync()
    expect(h.opened.map((item) => item.url)).toEqual([CHAT.url, MAIL.url])
    expect(h.watched).toEqual(['t1', 't2'])
    expect(h.watcher.presenceSessionId).toBe('ses_presence')
    expect(h.watcher.presenceEngine).toBe('local')
    // A fresh page has no counter: the mark is 0, and it is not news.
    expect(h.signals).toEqual([
      { engine: 'local', inboxId: 'inb_chat', count: 0, baseline: true },
      { engine: 'local', inboxId: 'inb_mail', count: 0, baseline: true },
    ])
  })

  it('adopts a tab already open on the same site instead of opening another', async () => {
    const open = new FakePage('t9', 'https://chat.example.com/app', '(2) Chat web')
    const h = harness({ inboxes: [CHAT], pages: [open] })
    await h.watcher.sync()
    expect(h.opened).toEqual([])
    expect(h.signals).toEqual([{ engine: 'local', inboxId: 'inb_chat', count: 2, baseline: true }])
  })

  it('reports each change of the counter, rises and falls alike', async () => {
    const h = harness({ inboxes: [CHAT] })
    await h.watcher.sync()
    const page = h.pages[0]
    page.setTitle('(1) Chat web')
    page.setTitle('(1) Chat web · typing')
    page.setTitle('(4) Chat web')
    page.setTitle('Chat web')
    await Promise.resolve()
    expect(h.signals.slice(1)).toEqual([
      { engine: 'local', inboxId: 'inb_chat', count: 1, baseline: false },
      { engine: 'local', inboxId: 'inb_chat', count: 4, baseline: false },
      { engine: 'local', inboxId: 'inb_chat', count: 0, baseline: false },
    ])
  })

  it('stops watching a removed inbox and everything when she is off, without closing tabs', async () => {
    const h = harness({ inboxes: [CHAT, MAIL] })
    await h.watcher.sync()
    h.state.inboxes = [MAIL]
    await h.watcher.sync()
    expect(h.watcher.watched().map((item) => item.inboxId)).toEqual(['inb_mail'])
    expect(h.pages[0].listening()).toBe(0)
    h.state.enabled = false
    await h.watcher.sync()
    expect(h.watcher.watched()).toEqual([])
    expect(h.watcher.presenceSessionId).toBeNull()
    expect(h.watcher.presenceEngine).toBeNull()
    expect(h.pages.every((page) => !page.gone)).toBe(true)
    expect(h.closed).toEqual([])
  })

  it('opens the tab again when the owner closed it', async () => {
    const h = harness({ inboxes: [CHAT] })
    await h.watcher.sync()
    h.pages[0].gone = true
    await h.watcher.sync()
    expect(h.opened.map((item) => item.url)).toEqual([CHAT.url, CHAT.url])
    expect(h.watcher.watched()).toEqual([{ inboxId: 'inb_chat', targetId: 't2', count: 0 }])
  })

  it('joins calls that arrive while it syncs', async () => {
    const h = harness({ inboxes: [CHAT] })
    await Promise.all([h.watcher.sync(), h.watcher.sync(), h.watcher.sync()])
    expect(h.opened.map((item) => item.url)).toEqual([CHAT.url])
  })

  it('skips an inbox whose address is not a web page', async () => {
    const h = harness({ inboxes: [{ id: 'inb_bad', name: 'Bad', url: 'file:///etc/passwd' }] })
    await h.watcher.sync()
    expect(h.opened).toEqual([])
    expect(h.watcher.watched()).toEqual([])
  })
})

describe('InboxWatcher with Presencia on a server', () => {
  it('watches the pages on this computer and tells the Engine where she lives', async () => {
    const h = harness({ inboxes: [CHAT], home: SERVER })
    await h.watcher.sync()
    // The tab lives in the browser this computer keeps for her, not in hers on the server.
    expect(h.opened).toEqual([{ where: 'srv-1/ses_on_server', url: CHAT.url }])
    expect(h.watcher.presenceSessionId).toBe('ses_on_server')
    expect(h.watcher.presenceEngine).toBe('srv-1')
    h.pages[0].setTitle('(3) Chat web')
    await Promise.resolve()
    expect(h.signals).toEqual([
      { engine: 'srv-1', inboxId: 'inb_chat', count: 0, baseline: true },
      { engine: 'srv-1', inboxId: 'inb_chat', count: 3, baseline: false },
    ])
  })

  it('follows her when she moves to the server: the tabs here close before the new ones open', async () => {
    const h = harness({ inboxes: [CHAT, MAIL] })
    await h.watcher.sync()
    const local = [...h.pages]
    // movePresence: the server adopts her (on in both for a moment), then this computer releases her.
    h.state.home = SERVER
    await h.watcher.sync()
    expect(h.closed).toEqual([{ where: 'local/ses_presence', targetIds: ['t1', 't2'] }])
    expect(local.every((page) => page.gone)).toBe(true)
    expect(h.log).toEqual(['open local/ses_presence', 'open local/ses_presence', 'close local/ses_presence', 'open srv-1/ses_on_server', 'open srv-1/ses_on_server'])
    expect(h.watcher.watched().map((item) => item.targetId)).toEqual(['t3', 't4'])
    // An old tab does not report any more; the new ones report to the server.
    local[0].setTitle('(9) Chat web')
    h.tabsOf(SERVER)[0].setTitle('(1) Chat web')
    await Promise.resolve()
    expect(h.signals.filter((signal) => !signal.baseline)).toEqual([{ engine: 'srv-1', inboxId: 'inb_chat', count: 1, baseline: false }])
  })

  it('follows her back home, also when she was off for a moment in between', async () => {
    const h = harness({ inboxes: [CHAT], home: SERVER })
    await h.watcher.sync()
    h.state.enabled = false
    await h.watcher.sync()
    expect(h.closed).toEqual([])
    h.state.enabled = true
    h.state.home = { engine: 'local', sessionId: 'ses_back_here' }
    await h.watcher.sync()
    expect(h.closed).toEqual([{ where: 'srv-1/ses_on_server', targetIds: ['t1'] }])
    expect(h.opened.at(-1)).toEqual({ where: 'local/ses_back_here', url: CHAT.url })
    expect(h.signals.at(-1)).toEqual({ engine: 'local', inboxId: 'inb_chat', count: 0, baseline: true })
  })

  it('a server that stops answering and comes back keeps the same tabs', async () => {
    const h = harness({ inboxes: [CHAT], home: SERVER })
    await h.watcher.sync()
    h.pages[0].setTitle('(2) Chat web')
    // Unreachable: no Engine says she is on, so she is not watched meanwhile.
    h.state.enabled = false
    await h.watcher.sync()
    expect(h.watcher.watched()).toEqual([])
    h.state.enabled = true
    await h.watcher.sync()
    expect(h.closed).toEqual([])
    expect(h.opened).toHaveLength(1)
    // Back: what is unread now is its mark again, not news.
    expect(h.signals.at(-1)).toEqual({ engine: 'srv-1', inboxId: 'inb_chat', count: 2, baseline: true })
  })

  it('this computer\'s Engine going away does not stop the pages kept for her on a server', async () => {
    const h = harness({ inboxes: [CHAT], home: SERVER })
    await h.watcher.sync()
    h.watcher.engineLost('local')
    expect(h.watcher.watched()).toHaveLength(1)
    h.watcher.engineLost('srv-1')
    expect(h.watcher.watched()).toEqual([])
    expect(h.pages.every((page) => !page.gone)).toBe(true)
  })

  it('with her here, losing this computer\'s Engine stops watching until it is back', async () => {
    const h = harness({ inboxes: [CHAT] })
    await h.watcher.sync()
    h.watcher.engineLost('srv-1')
    expect(h.watcher.watched()).toHaveLength(1)
    h.watcher.engineLost('local')
    expect(h.watcher.watched()).toEqual([])
    await h.watcher.sync()
    expect(h.opened).toHaveLength(1)
    expect(h.closed).toEqual([])
    expect(h.watcher.watched()).toHaveLength(1)
  })
})
