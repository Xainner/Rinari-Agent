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
 *
 * Presencia puede vivir aquí o en un servidor (plan «Entornos», E6b). Sus
 * bandejas de página son de este equipo en los dos casos: el vigilante sigue
 * adonde vive (`InboxHome`), abre las pestañas aquí y le cuenta a **ese**
 * Engine. Cuando se muda, las pestañas del sitio que deja se cierran antes de
 * abrir las nuevas: una mensajería web suele admitir una sola pestaña abierta
 * por perfil, y la vieja dejaría a la nueva sin contador.
 */

export interface BrowserInbox {
  id: string
  name: string
  url: string
}

/** Dónde vive Presencia: el Engine y su conversación allí. */
export interface InboxHome {
  engine: string
  sessionId: string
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
  /** Dónde vive Presencia encendida y sus bandejas de tipo página; `null` si está apagada. */
  presence(): Promise<(InboxHome & { inboxes: BrowserInbox[] }) | null>
  /**
   * Las pestañas del navegador de este equipo para sus bandejas: el de su
   * conversación si vive aquí, o el que este equipo le guarda si vive en otro
   * entorno (lo prepara si no existe).
   */
  pages(home: InboxHome): Promise<WatchedPage[]>
  /** Abre la dirección en una pestaña de ese navegador, sin traerla al frente. */
  open(home: InboxHome, url: string): Promise<WatchedPage>
  /** Sin freno de fondo para esa pestaña. */
  watch(home: InboxHome, page: WatchedPage): void
  /** Cierra las pestañas que se miraban para un sitio donde ya no vive. */
  close(home: InboxHome, targetIds: string[]): Promise<void>
  /** El Engine donde vive: subió, bajó o es la marca inicial (`baseline`, sin aviso). */
  signal(home: InboxHome, inboxId: string, count: number, title: string, baseline: boolean): Promise<void>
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

function sameHome(a: InboxHome | null, b: InboxHome | null): boolean {
  return a !== null && b !== null && a.engine === b.engine && a.sessionId === b.sessionId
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
  /** Dónde vive según la última lectura; `null` si está apagada. */
  private home: InboxHome | null = null
  /**
   * Las pestañas que se miraban donde vivía al dejar de mirar: si vuelve ahí
   * se adoptan; si vive en otro sitio, se cierran.
   */
  private left: { home: InboxHome; targetIds: string[] } | null = null

  constructor(private readonly deps: InboxWatcherDeps) {}

  /** La conversación de Presencia, para que el navegador le dé su perfil. */
  get presenceSessionId(): string | null {
    return this.home?.sessionId ?? null
  }

  /** El Engine donde vive Presencia. */
  get presenceEngine(): string | null {
    return this.home?.engine ?? null
  }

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
    const targetIds = [...this.watching.values()].map((item) => item.targetId)
    if (this.home && targetIds.length > 0) this.left = { home: this.home, targetIds }
    for (const item of this.watching.values()) item.stop()
    this.watching.clear()
  }

  /**
   * Ese Engine se fue. Si ella vive ahí, se deja de mirar hasta que vuelva; si
   * vive en otro, se sigue: sus pestañas no dependen de él.
   */
  engineLost(engine: string): void {
    if (this.home?.engine === engine) this.stop()
  }

  /** Qué bandeja mira cada pestaña ahora mismo. */
  watched(): Array<{ inboxId: string; targetId: string; count: number }> {
    return [...this.watching.values()].map(({ inboxId, targetId, count }) => ({ inboxId, targetId, count }))
  }

  private async syncOnce(): Promise<void> {
    const presence = await this.deps.presence()
    const home: InboxHome | null = presence ? { engine: presence.engine, sessionId: presence.sessionId } : null
    if (this.home && !sameHome(this.home, home)) this.stop()
    this.home = home
    if (home && this.left) {
      const left = this.left
      this.left = null
      // Se mudó: sus pestañas de allí se cierran antes de abrir las de aquí.
      if (!sameHome(left.home, home)) {
        try {
          await this.deps.close(left.home, left.targetIds)
        } catch (error) {
          this.deps.onError?.('closing the inbox tabs she left failed', error)
        }
      }
    }
    if (!presence || !home || presence.inboxes.length === 0) {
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
    let pages = await this.deps.pages(home)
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
        page = await this.deps.open(home, inbox.url)
        pages = [...pages, page]
      }
      this.follow(home, inbox, page)
    }
  }

  private follow(home: InboxHome, inbox: BrowserInbox, page: WatchedPage): void {
    this.deps.watch(home, page)
    const item: Watching = { inboxId: inbox.id, targetId: page.targetId, count: unreadCount(page.title()), stop: () => {} }
    // Lo que ya estaba sin leer al empezar a mirar es la marca, no un aviso:
    // abrir la app no la despierta por mensajes viejos.
    void this.report(home, item, page.title(), true)
    item.stop = page.onTitle((title) => {
      const count = unreadCount(title)
      if (count === item.count) return
      item.count = count
      void this.report(home, item, title, false)
    })
    this.watching.set(inbox.id, item)
  }

  private async report(home: InboxHome, item: Watching, title: string, baseline: boolean): Promise<void> {
    try {
      await this.deps.signal(home, item.inboxId, unreadCount(title), title, baseline)
    } catch (error) {
      this.deps.onError?.(`inbox ${item.inboxId} signal failed`, error)
    }
  }
}
