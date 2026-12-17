import { describe, expect, it } from 'vitest'

import { InboxWatcher, unreadCount, type BrowserInbox, type InboxWatcherDeps, type WatchedPage } from './inboxWatcher'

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

function harness(initial: { inboxes: BrowserInbox[]; pages?: FakePage[]; enabled?: boolean }) {
  const state = { enabled: initial.enabled ?? true, inboxes: initial.inboxes }
  const pages = [...(initial.pages ?? [])]
  const signals: Array<{ inboxId: string; count: number; baseline: boolean }> = []
  const opened: string[] = []
  const watched: string[] = []
  let next = 1
  const deps: InboxWatcherDeps = {
    presence: async () => (state.enabled ? { sessionId: 'ses_presence', inboxes: state.inboxes } : null),
    pages: async () => pages.filter((page) => !page.gone),
    open: async (_sessionId, url) => {
      opened.push(url)
      const page = new FakePage(`t${next++}`, url, '')
      pages.push(page)
      return page
    },
    watch: (_sessionId, page) => {
      watched.push(page.targetId)
    },
    signal: async (inboxId, count, _title, baseline) => {
      signals.push({ inboxId, count, baseline })
    },
  }
  return { watcher: new InboxWatcher(deps), state, pages, signals, opened, watched }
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
    expect(h.opened).toEqual([CHAT.url, MAIL.url])
    expect(h.watched).toEqual(['t1', 't2'])
    expect(h.watcher.presenceSessionId).toBe('ses_presence')
    // A fresh page has no counter: the mark is 0, and it is not news.
    expect(h.signals).toEqual([
      { inboxId: 'inb_chat', count: 0, baseline: true },
      { inboxId: 'inb_mail', count: 0, baseline: true },
    ])
  })

  it('adopts a tab already open on the same site instead of opening another', async () => {
    const open = new FakePage('t9', 'https://chat.example.com/app', '(2) Chat web')
    const h = harness({ inboxes: [CHAT], pages: [open] })
    await h.watcher.sync()
    expect(h.opened).toEqual([])
    expect(h.signals).toEqual([{ inboxId: 'inb_chat', count: 2, baseline: true }])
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
      { inboxId: 'inb_chat', count: 1, baseline: false },
      { inboxId: 'inb_chat', count: 4, baseline: false },
      { inboxId: 'inb_chat', count: 0, baseline: false },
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
    expect(h.pages.every((page) => !page.gone)).toBe(true)
  })

  it('opens the tab again when the owner closed it', async () => {
    const h = harness({ inboxes: [CHAT] })
    await h.watcher.sync()
    h.pages[0].gone = true
    await h.watcher.sync()
    expect(h.opened).toEqual([CHAT.url, CHAT.url])
    expect(h.watcher.watched()).toEqual([{ inboxId: 'inb_chat', targetId: 't2', count: 0 }])
  })

  it('joins calls that arrive while it syncs', async () => {
    const h = harness({ inboxes: [CHAT] })
    await Promise.all([h.watcher.sync(), h.watcher.sync(), h.watcher.sync()])
    expect(h.opened).toEqual([CHAT.url])
  })

  it('skips an inbox whose address is not a web page', async () => {
    const h = harness({ inboxes: [{ id: 'inb_bad', name: 'Bad', url: 'file:///etc/passwd' }] })
    await h.watcher.sync()
    expect(h.opened).toEqual([])
    expect(h.watcher.watched()).toEqual([])
  })
})
