/**
 * Las bandejas de Presencia en el navegador (plan 0.4.6 §11.2, «Rinari
 * atiende tus mensajes»).
 *
 * Cada bandeja de tipo página (la mensajería web que el dueño le dio) vive
 * como una pestaña del navegador de Presencia, en su perfil. Aquí se mira solo
 * el contador del título («(3) …»): cuando sube, se le avisa al Engine
 * (`presence.inbox.signal`), que la despierta con las reglas de esa bandeja.
 * Nada se escribe por sitio: cualquier mensajería que ponga su contador en el
 * título sirve.
 *
 * La pestaña no se frena en segundo plano (`watchPage`): con la ventana en la
 * bandeja del sistema sigue recibiendo y cambiando su título. Una página que
 * solo redibuja su título en cada cuadro (requestAnimationFrame) no lo cambia
 * con la ventana oculta: es un límite conocido.
 */

export interface BrowserInbox {
  id: string
  name: string
  url: string
}

/** Lo que el vigilante necesita de una pestaña. */
export interface WatchedPage {
  targetId: string
  url(): string
  title(): string
  /** Se llama con cada título nuevo; devuelve cómo dejar de escuchar. */
  onTitle(listener: (title: string) => void): () => void
  destroyed(): boolean
}

export interface InboxWatcherDeps {
  /** Presencia encendida, su conversación y sus bandejas de tipo página. */
  presence(): Promise<{ sessionId: string; inboxes: BrowserInbox[] } | null>
  /** Las pestañas del navegador de esa conversación (lo prepara si no existe). */
  pages(sessionId: string): Promise<WatchedPage[]>
  /** Abre la dirección en una pestaña de esa conversación, sin traerla al frente. */
  open(sessionId: string, url: string): Promise<WatchedPage>
  /** Sin freno de fondo para esa pestaña. */
  watch(sessionId: string, page: WatchedPage): void
  /** El Engine: subió, bajó o es la marca inicial (`baseline`, sin aviso). */
  signal(inboxId: string, count: number, title: string, baseline: boolean): Promise<void>
  onError?(message: string, error: unknown): void
}

const COUNTER = /\((\d{1,4})\+?\)/

/** El contador de no leídos que una mensajería web pone en su título; 0 sin él. */
export function unreadCount(title: string): number {
  const match = COUNTER.exec(title ?? '')
  return match ? Number(match[1]) : 0
}

function originOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null
  } catch {
    return null
  }
}

interface Watching {
  inboxId: string
  targetId: string
  count: number
  stop: () => void
}

export class InboxWatcher {
  private watching = new Map<string, Watching>()
  private syncing: Promise<void> | null = null
  private again = false
  /** La conversación de Presencia, para que el navegador le dé su perfil. */
  presenceSessionId: string | null = null

  constructor(private readonly deps: InboxWatcherDeps) {}

  /**
   * Abre o adopta una pestaña por bandeja y empieza a mirar su título. Varias
   * llamadas seguidas se juntan en una.
   */
  sync(): Promise<void> {
    if (this.syncing) {
      this.again = true
      return this.syncing
    }
    this.syncing = (async () => {
      try {
        do {
          this.again = false
          await this.syncOnce()
        } while (this.again)
      } catch (error) {
        this.deps.onError?.('inbox sync failed', error)
      } finally {
        this.syncing = null
      }
    })()
    return this.syncing
  }

  /** Deja de mirar todo (Presencia apagada, el Engine se fue). Las pestañas quedan. */
  stop(): void {
    for (const item of this.watching.values()) item.stop()
    this.watching.clear()
  }

  /** Qué bandeja mira cada pestaña ahora mismo. */
  watched(): Array<{ inboxId: string; targetId: string; count: number }> {
    return [...this.watching.values()].map(({ inboxId, targetId, count }) => ({ inboxId, targetId, count }))
  }

  private async syncOnce(): Promise<void> {
    const presence = await this.deps.presence()
    this.presenceSessionId = presence?.sessionId ?? null
    if (!presence || presence.inboxes.length === 0) {
      this.stop()
      return
    }
    const wanted = new Map(presence.inboxes.map((inbox) => [inbox.id, inbox]))
    for (const [inboxId, item] of this.watching) {
      if (!wanted.has(inboxId)) {
        item.stop()
        this.watching.delete(inboxId)
      }
    }
    let pages = await this.deps.pages(presence.sessionId)
    for (const inbox of presence.inboxes) {
      const current = this.watching.get(inbox.id)
      if (current && pages.some((page) => page.targetId === current.targetId && !page.destroyed())) continue
      if (current) {
        current.stop()
        this.watching.delete(inbox.id)
      }
      const origin = originOf(inbox.url)
      if (!origin) continue
      const taken = new Set([...this.watching.values()].map((item) => item.targetId))
      let page = pages.find((candidate) => !taken.has(candidate.targetId) && originOf(candidate.url()) === origin)
      if (!page) {
        page = await this.deps.open(presence.sessionId, inbox.url)
        pages = [...pages, page]
      }
      this.follow(presence.sessionId, inbox, page)
    }
  }

  private follow(sessionId: string, inbox: BrowserInbox, page: WatchedPage): void {
    this.deps.watch(sessionId, page)
    const item: Watching = { inboxId: inbox.id, targetId: page.targetId, count: unreadCount(page.title()), stop: () => {} }
    // Lo que ya estaba sin leer al empezar a mirar es la marca, no un aviso:
    // abrir la app no la despierta por mensajes viejos.
    void this.report(item, page.title(), true)
    item.stop = page.onTitle((title) => {
      const count = unreadCount(title)
      if (count === item.count) return
      item.count = count
      void this.report(item, title, false)
    })
    this.watching.set(inbox.id, item)
  }

  private async report(item: Watching, title: string, baseline: boolean): Promise<void> {
    try {
      await this.deps.signal(item.inboxId, unreadCount(title), title, baseline)
    } catch (error) {
      this.deps.onError?.(`inbox ${item.inboxId} signal failed`, error)
    }
  }
}
