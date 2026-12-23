// Notificaciones del sistema (documento 02 §7): disponibilidad real, dedupe y
// clic que resuelve el destino sin enviar nada.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NotificationTarget } from '../../shared/contracts'

const shown: Array<{ title: string; body: string }> = []
const clicks: Array<() => void> = []
const created: Array<{ options: Record<string, unknown>; handlers: Record<string, (details?: unknown) => void> }> = []
/** Who Windows tells of every click, with or without the notice's object. */
let windows: ((details: { type: string; arguments: string; actionIndex?: number; reply?: string }) => void) | null = null
let supported = true
/** What the system says of a notice it is asked to show. */
let system: 'shows' | 'fails' | 'says nothing' = 'shows'

vi.mock('electron', () => ({
  Notification: Object.assign(
    class {
      private readonly handlers: Record<string, (details?: unknown) => void> = {}
      constructor(readonly options: { title: string; body: string }) {
        shown.push({ title: options.title, body: options.body })
        created.push({ options, handlers: this.handlers })
      }
      on(event: string, handler: (details?: unknown) => void) {
        this.handlers[event] = handler
        if (event === 'click') clicks.push(handler as () => void)
      }
      show() {
        if (system === 'shows') this.handlers.show?.()
        if (system === 'fails') (this.handlers.failed as (event: unknown, error: string) => void)?.({}, 'the platform refused it')
      }
    },
    {
      isSupported: () => supported,
      handleActivation: (callback: typeof windows) => { windows = callback },
    },
  ),
}))

const { createNotifications, DEDUPE_WINDOW_MS, SHOWN_WAIT_MS } = await import('./notifications')
const { createNoticeMemory } = await import('./noticeMemory')

let activated: NotificationTarget[]
let replies: Array<{ target: NotificationTarget; text: string }>
let focused: number
let folder: string

/** Rinari as it starts: what the last one kept is there, and its page does not listen yet. */
function start(platform: NodeJS.Platform = 'win32') {
  const notifications = createNotifications({
    onActivate: (target) => activated.push(target),
    onReply: (reply) => replies.push(reply),
    focusWindow: () => (focused += 1),
    memory: createNoticeMemory(join(folder, 'notices.json')),
    replyLabel: () => 'Responder',
    platform,
  })
  notifications.start()
  return notifications
}

/** With its page already open. */
function service() {
  const notifications = start()
  notifications.setListening(true)
  return notifications
}

const idOf = (index: number) => created[index].options.id as string

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'rinari-notices-'))
  windows = null
  shown.length = 0
  clicks.length = 0
  created.length = 0
  activated = []
  replies = []
  focused = 0
  supported = true
  system = 'shows'
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(folder, { recursive: true, force: true })
})

describe('disponibilidad', () => {
  it('sin soporte del sistema lo dice, y no muestra nada', async () => {
    // Un permiso ausente se reporta ausente, no como éxito simulado.
    supported = false
    const notifications = service()
    expect(notifications.support()).toEqual({ canSend: false, canActivateTarget: false })
    expect(await notifications.send({ title: 'a', body: 'b' })).toBe(false)
    expect(shown).toEqual([])
  })

  it('con soporte, notifica y lo confirma', async () => {
    const notifications = service()
    expect(notifications.support()).toEqual({ canSend: true, canActivateTarget: true })
    expect(await notifications.send({ title: 'Turno terminado', body: 'demo' })).toBe(true)
    expect(shown).toEqual([{ title: 'Turno terminado', body: 'demo' }])
  })
})

describe('asked for is not shown', () => {
  const notice = { title: 'Turno terminado', body: 'demo' }

  it('one the system refuses was not shown, and the same notice can go out again at once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const notifications = service()
    system = 'fails'
    expect(await notifications.send(notice)).toBe(false)
    expect(warn).toHaveBeenCalledWith(expect.any(String), 'the platform refused it')
    system = 'shows'
    expect(await notifications.send(notice)).toBe(true)
    // This one is on screen: repeating it is what the window is for.
    expect(await notifications.send(notice)).toBe(false)
    expect(shown).toHaveLength(2)
    warn.mockRestore()
  })

  it('without a word from the system nobody knows, so it does not count as shown', async () => {
    const notifications = service()
    system = 'says nothing'
    const answer = vi.fn()
    void notifications.send(notice).then(answer)
    await vi.advanceTimersByTimeAsync(SHOWN_WAIT_MS - 1)
    expect(answer).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(answer).toHaveBeenCalledWith(false)
    // It may be on screen all the same: it is not tried again on its own, and its click still works.
    expect(await notifications.send(notice)).toBe(false)
    clicks[0]()
    expect(focused).toBe(1)
  })
})

describe('the owner’s switch', () => {
  it('off, nothing goes out, not even what main says by itself; on again, it does', async () => {
    const notifications = service()
    const notice = { title: 'Rinari is still in the tray', body: 'demo' }
    notifications.setEnabled(false)
    expect(await notifications.send(notice)).toBe(false)
    expect(shown).toEqual([])
    // It was not taken as given: with the switch on it goes out at once.
    notifications.setEnabled(true)
    expect(await notifications.send(notice)).toBe(true)
    expect(shown).toHaveLength(1)
  })
})

describe('deduplicación', () => {
  it('el mismo aviso repetido no sale dos veces', async () => {
    const notifications = service()
    const aviso = { title: 'Turno terminado', body: 'demo', target: { sessionId: 'ses_a' } }
    expect(await notifications.send(aviso)).toBe(true)
    expect(await notifications.send(aviso)).toBe(false)
    expect(shown).toHaveLength(1)
  })

  it('un destino distinto no es el mismo aviso', async () => {
    const notifications = service()
    await notifications.send({ title: 'Turno terminado', body: 'demo', target: { sessionId: 'ses_a' } })
    expect(await notifications.send({ title: 'Turno terminado', body: 'demo', target: { sessionId: 'ses_b' } })).toBe(
      true,
    )
    expect(shown).toHaveLength(2)
  })

  it('pasada la ventana vuelve a mostrarse', async () => {
    const notifications = service()
    const aviso = { title: 'Turno terminado', body: 'demo' }
    await notifications.send(aviso)
    vi.advanceTimersByTime(DEDUPE_WINDOW_MS + 1)
    expect(await notifications.send(aviso)).toBe(true)
    expect(shown).toHaveLength(2)
  })
})

describe('clic del usuario', () => {
  it('enfoca la ventana y resuelve el destino, sin enviar nada', () => {
    const notifications = service()
    notifications.send({ title: 'Te necesita', body: 'demo', target: { sessionId: 'ses_a', turnId: 't1' } })
    clicks[0]()
    expect(focused).toBe(1)
    expect(activated).toEqual([{ sessionId: 'ses_a', turnId: 't1' }])
  })

  it('un aviso sin destino activa vacío, no inventa uno', () => {
    const notifications = service()
    notifications.send({ title: 'a', body: 'b' })
    clicks[0]()
    expect(activated).toEqual([{}])
  })
})

describe('botones y «Responder» (#64)', () => {
  const aviso = {
    title: 'Logo nuevo',
    body: 'El plan está listo: Migrar',
    target: { sessionId: 'ses_a', turnId: 't1' },
    actions: [{ id: 'review-plan' as const, label: 'Revisar plan' }],
    reply: { placeholder: 'Responder a Rinari' },
  }

  it('pide los botones y la caja de respuesta al sistema', () => {
    service().send(aviso)
    expect(created[0].options).toMatchObject({ actions: [{ type: 'button', text: 'Revisar plan' }], hasReply: true, replyPlaceholder: 'Responder a Rinari' })
  })

  it('un botón trae la ventana y dice cuál se pulsó', () => {
    service().send(aviso)
    created[0].handlers.action({ actionIndex: 0, selectionIndex: -1 })
    expect(focused).toBe(1)
    expect(activated).toEqual([{ sessionId: 'ses_a', turnId: 't1', action: 'review-plan' }])
  })

  it('responder manda el texto a esa conversación sin traer la ventana; vacío no manda nada', () => {
    service().send(aviso)
    created[0].handlers.reply({ reply: '  sí, adelante  ' })
    expect(replies).toEqual([{ target: { sessionId: 'ses_a', turnId: 't1' }, text: 'sí, adelante' }])
    expect(focused).toBe(0)
    service().send({ ...aviso, target: { sessionId: 'ses_b', turnId: 't2' } })
    created[1].handlers.reply({ reply: '   ' })
    expect(replies).toHaveLength(1)
  })

  it('sin quien reciba la respuesta, no ofrece la caja', () => {
    const memory = createNoticeMemory(join(folder, 'notices.json'))
    createNotifications({ onActivate: () => {}, focusWindow: () => {}, memory, replyLabel: () => 'Responder' }).send(aviso)
    expect(created[0].options.hasReply).toBeUndefined()
  })
})

describe('a click on a notice nobody has in hand', () => {
  const notice = { title: 'Reminder', body: 'Drink water', target: { kind: 'schedules' as const, taskId: 'sch_1', engine: 'srv' } }
  const click = (index: number) => windows?.({ type: 'click', arguments: `type=click&tag=${idOf(index)}` })

  it('Windows gets the notice with its id in its body, so its click says which one it was', async () => {
    await service().send(notice)
    expect(created[0].options.toastXml).toContain(`<toast launch="type=click&amp;tag=${idOf(0)}">`)
    // Only Windows reads it.
    await start('linux').send(notice)
    expect(created[1].options).not.toHaveProperty('toastXml')
  })

  it('off the screen it is still in the system’s list: a click there opens what it said', async () => {
    await service().send(notice)
    created[0].handlers.close({ reason: 'timedOut' })
    click(0)
    expect(focused).toBe(1)
    expect(activated).toEqual([notice.target])
  })

  it('told twice, by its object and by the app, it opens once, whichever comes first', async () => {
    const notifications = service()
    await notifications.send(notice)
    clicks[0]()
    click(0)
    expect(activated).toEqual([notice.target])
    await notifications.send({ ...notice, target: { sessionId: 'ses_a' }, actions: [{ id: 'open', label: 'Abrir' }], reply: { placeholder: 'x' } })
    windows?.({ type: 'reply', arguments: `type=reply&tag=${idOf(1)}`, reply: 'go on' })
    created[1].handlers.reply({ reply: 'go on' })
    expect(replies).toEqual([{ target: { sessionId: 'ses_a' }, text: 'go on' }])
    expect(focused).toBe(1)
  })

  it('with Rinari closed it starts it, and waits until the app can open it', async () => {
    await service().send({ ...notice, actions: [{ id: 'open', label: 'Abrir' }] })
    const next = start()
    windows?.({ type: 'action', arguments: `type=action&action=0&tag=${idOf(0)}`, actionIndex: 0 })
    expect(focused).toBe(1)
    expect(activated).toEqual([])
    next.setListening(true)
    // Whoever sent it is gone: the app is told, to open it by itself.
    expect(activated).toEqual([{ ...notice.target, action: 'open', earlier: true }])
    next.setListening(true)
    expect(activated).toHaveLength(1)
  })

  it('one that does not say which it was, or that nobody remembers, opens the bell', () => {
    service()
    windows?.({ type: 'click', arguments: '' })
    windows?.({ type: 'click', arguments: 'type=click&tag=unknown' })
    expect(activated).toEqual([{ kind: 'bell', earlier: true }, { kind: 'bell', earlier: true }])
    expect(focused).toBe(2)
    // What was written in it is not lost without a word.
    windows?.({ type: 'reply', arguments: 'type=reply&tag=another', reply: ' call me ' })
    expect(replies).toEqual([{ target: { kind: 'bell', earlier: true }, text: 'call me' }])
    expect(focused).toBe(3)
  })

  it('while it waits, the last opening wins; an answer and a button that sends are never dropped', async () => {
    const notifications = start()
    await notifications.send({ ...notice, body: 'first' })
    await notifications.send({ title: 'Reply for Ana', body: 'Yes', target: { proposalId: 'rep_1' }, actions: [{ id: 'send-reply', label: 'Enviar' }] })
    await notifications.send({ ...notice, body: 'answered', target: { sessionId: 'ses_b' }, reply: { placeholder: 'x' } })
    await notifications.send({ ...notice, body: 'last', target: { sessionId: 'ses_c' } })
    click(0)
    created[1].handlers.action({ actionIndex: 0 })
    created[2].handlers.reply({ reply: 'go on' })
    click(3)
    expect([activated, replies]).toEqual([[], []])
    notifications.setListening(true)
    expect(activated).toEqual([{ proposalId: 'rep_1', action: 'send-reply' }, { sessionId: 'ses_c' }])
    expect(replies).toEqual([{ target: { sessionId: 'ses_b' }, text: 'go on' }])
  })

  it('a page that loads again does not remember what the one before sent, and is waited for', async () => {
    const notifications = service()
    await notifications.send(notice)
    notifications.pageGone()
    click(0)
    expect(activated).toEqual([])
    notifications.setListening(true)
    expect(activated).toEqual([{ ...notice.target, earlier: true }])
  })

  it('a reply told again leaves the notice before it without its buttons: its text, or who it is for, may be others', async () => {
    const notifications = service()
    const proposal = (body: string) => ({ title: 'Reply for Ana', body, target: { proposalId: 'rep_1' }, actions: [{ id: 'send-reply' as const, label: 'Enviar' }], reply: { placeholder: 'x' } })
    await notifications.send(proposal('At seven'))
    await notifications.send(proposal('It came back. At eight'))
    created[0].handlers.action({ actionIndex: 0 })
    expect(activated).toEqual([{ kind: 'bell', earlier: true }])
    created[1].handlers.action({ actionIndex: 0 })
    expect(activated[1]).toEqual({ proposalId: 'rep_1', action: 'send-reply' })
  })

  it('without the system’s support nothing is asked of it, nor outside Windows', () => {
    supported = false
    start()
    expect(windows).toBeNull()
    supported = true
    start('darwin')
    expect(windows).toBeNull()
  })
})

describe('una respuesta que propuso Presencia (plan 0.4.6 §11.2)', () => {
  it('«Enviar» y la caja de cambiarla vuelven con la respuesta, no con su chat', () => {
    const notifications = service()
    const target = { sessionId: 'ses_presence', proposalId: 'rep_1' }
    notifications.send({
      title: 'Respuesta para Ana',
      body: 'Sí, a las 7 estoy.',
      target,
      actions: [{ id: 'send-reply', label: 'Enviar' }],
      reply: { placeholder: 'Escribe otra respuesta…' },
    })
    const [native] = created
    expect(native.options).toMatchObject({ actions: [{ type: 'button', text: 'Enviar' }], hasReply: true })
    native.handlers.action({ actionIndex: 0 })
    expect(activated).toEqual([{ ...target, action: 'send-reply' }])
    // Each notice is answered once: another one, changed instead of sent.
    notifications.send({ title: 'Respuesta para Ana', body: 'Sí, a las 8.', target, reply: { placeholder: 'Escribe otra respuesta…' } })
    created[1].handlers.reply({ reply: '  Llego 7:15  ' })
    expect(replies).toEqual([{ target, text: 'Llego 7:15' }])
  })

  it('dos propuestas con el mismo texto no se deduplican entre sí', async () => {
    const notifications = service()
    const aviso = { title: 'Respuesta para Ana', body: 'Sí', target: { sessionId: 'p', proposalId: 'rep_1' } }
    expect(await notifications.send(aviso)).toBe(true)
    expect(await notifications.send({ ...aviso, target: { sessionId: 'p', proposalId: 'rep_2' } })).toBe(true)
    expect(await notifications.send(aviso)).toBe(false)
  })
})
