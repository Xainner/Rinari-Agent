// Notificaciones del sistema (documento 02 §7): disponibilidad real, dedupe y
// clic que resuelve el destino sin enviar nada.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const shown: Array<{ title: string; body: string }> = []
const clicks: Array<() => void> = []
const created: Array<{ options: Record<string, unknown>; handlers: Record<string, (details?: unknown) => void> }> = []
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
    { isSupported: () => supported },
  ),
}))

const { createNotifications, DEDUPE_WINDOW_MS, SHOWN_WAIT_MS } = await import('./notifications')

let activated: Array<{ sessionId?: string; turnId?: string; action?: string }>
let replies: Array<{ target: { sessionId?: string; turnId?: string }; text: string }>
let focused: number

function service() {
  return createNotifications({
    onActivate: (target) => activated.push(target),
    onReply: (reply) => replies.push(reply),
    focusWindow: () => (focused += 1),
  })
}

beforeEach(() => {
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
    createNotifications({ onActivate: () => {}, focusWindow: () => {} }).send(aviso)
    expect(created[0].options.hasReply).toBeUndefined()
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
    native.handlers.reply({ reply: '  Llego 7:15  ' })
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
