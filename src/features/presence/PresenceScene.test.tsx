// @vitest-environment jsdom
// La vista de Presencia (idea-presencia.md §3.5): la escena del orbe, «Mientras
// no estabas» y «Su día», con lo que la app ya sabe.
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider, translate } from '../../i18n'
import { engineApi, type ScheduledTask } from '../../services/engine'
import type { SessionAttention } from '../../stores/boardAttention'
import type { CenterNotification } from '../../stores/notificationCenter'
import type { SessionPending } from '../notifications/attentionIndicators'
import type { TurnTimeline } from '../activity/types'
import { buildBriefing, buildDay, type BriefItem } from './briefing'
import PresenceBrief from './PresenceBrief'
import PresencePanel, { nextLabel } from './PresencePanel'
import { sceneFromOrb } from './scene'
import { isSpokenText, SpokenText, spokenSegments } from './SpokenText'
import { AWAY_MS, readSeenAt, usePresenceAway, writeSeenAt } from './usePresenceAway'

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('es', key, vars)
const wrap = (node: ReactNode) => render(<I18nProvider lang="es">{node}</I18nProvider>)
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })
beforeEach(() => window.localStorage.clear())

const NOW = new Date(2026, 11, 15, 15, 0).getTime()
const HOUR = 3_600_000

const attentionOf = (turns: Array<{ id: string; state: 'baseline' | 'unread' | 'seen'; outcome: 'completed' | 'failed' | 'cancelled'; at: number }>): SessionAttention => ({
  initialized: true,
  lastSeenTurnId: null,
  trackedActiveTurnIds: [],
  turns: Object.fromEntries(turns.map((turn) => [turn.id, { turnId: turn.id, state: turn.state, outcome: turn.outcome, completedAt: turn.at }])),
})
const pendingOf = (sessionId: string, needsYou: boolean): SessionPending => ({ sessionId, needsYou, unread: [], working: false })
const notice = (id: string, at: number, extra: Partial<CenterNotification> = {}): CenterNotification => ({ id, module: 'schedules', title: `Aviso ${id}`, at, read: false, ...extra })
const turnOf = (turnId: string, ask: string, answer: string | null, at: number): TurnTimeline => ({
  turnId,
  sessionId: 'p',
  status: answer ? 'completed' : 'running',
  startedAt: at,
  completedAt: answer ? at + 5_000 : undefined,
  userMessage: ask,
  items: answer ? [{ type: 'model', id: `m-${turnId}`, outputKind: 'final', content: answer, occurredAt: at + 5_000 }] : [],
}) as unknown as TurnTimeline
const titles: Record<string, string> = { a: 'Orbe · fase 3', b: 'Gateway · WhatsApp', c: 'Hangar', p: 'Rinari' }
const common = { presenceId: 'p', profileId: null, titleOf: (id: string) => titles[id] ?? id, noticeTitle: (item: CenterNotification) => item.title }

describe('sceneFromOrb', () => {
  it('says what she does now, or that she is here', () => {
    expect(sceneFromOrb({ presence: true, state: 'working', pill: 'Abriendo YouTube en Chrome', busy: true }, t)).toEqual({ state: 'working', line: 'Abriendo YouTube en Chrome', tone: 'live' })
    expect(sceneFromOrb({ presence: true, state: 'working', pill: null, busy: true }, t).line).toBe('Trabajando…')
    expect(sceneFromOrb({ presence: true, state: 'thinking', pill: null, busy: true }, t)).toMatchObject({ line: 'Pensando…', tone: 'live' })
    expect(sceneFromOrb({ presence: true, state: 'approval', pill: 'Enviar un mensaje', busy: true }, t)).toMatchObject({ state: 'approval', line: 'Enviar un mensaje', tone: 'warning' })
    expect(sceneFromOrb({ presence: true, state: 'error', pill: 'Sin conexión', busy: false }, t)).toMatchObject({ line: 'Sin conexión', tone: 'danger' })
    // Her answer already reads below: the orb only says it is done.
    expect(sceneFromOrb({ presence: true, state: 'message', pill: 'Listo: ya suena…', busy: false }, t)).toMatchObject({ state: 'message', line: 'Listo', tone: 'done' })
    expect(sceneFromOrb({ presence: true, state: 'idle', pill: null, busy: false }, t)).toEqual({ state: 'idle', line: 'Aquí estoy', tone: 'calm' })
    expect(sceneFromOrb({ presence: false, state: 'working', pill: 'x', busy: true }, t).state).toBe('idle')
  })
})

describe('spoken answers', () => {
  it('says only short, plain answers as a subtitle', () => {
    expect(isSpokenText('Listo: K/DA, «Firestarter», ya suena en tu Chrome.')).toBe(true)
    expect(isSpokenText('Terminó el build.\nLas pruebas pasan.')).toBe(true)
    expect(isSpokenText('Usa `npm test` para probar.')).toBe(false)
    expect(isSpokenText('Pasos:\n- uno\n- dos')).toBe(false)
    // Bold and italics fit a subtitle (real use: «Ya suena **«Again»** de YUI…»).
    expect(isSpokenText('Ya suena **«Again»** de YUI, el opening 1 de Fullmetal Alchemist.')).toBe(true)
    expect(isSpokenText('Eso fue _rapidísimo_, ¿verdad? *Otra* vez.')).toBe(true)
    expect(isSpokenText('2 * 3 = 6')).toBe(false)
    expect(isSpokenText('Mira **esto')).toBe(false)
    expect(isSpokenText('Abre nombre_de_archivo.txt')).toBe(false)
    expect(isSpokenText('# Título\nAlgo')).toBe(false)
    expect(isSpokenText('Está en https://rinari.ai')).toBe(false)
    expect(isSpokenText('x'.repeat(500))).toBe(true)
    expect(isSpokenText('x'.repeat(501))).toBe(false)
    // Up to three paragraphs (real use: her greeting of three short paragraphs).
    expect(isSpokenText('¡Hola, mi amor! 🎀\n\n¿Cómo te fue en la Daily? ¿Estás bien?\n\nSi viene calma, ¿revisamos la casa? 💕')).toBe(true)
    expect(isSpokenText('Uno.\n\nDos.\n\nTres.\n\nCuatro.')).toBe(false)
    expect(isSpokenText('   ')).toBe(false)
  })

  it('shows bold and italics as emphasis, without their marks', () => {
    expect(spokenSegments('Ya suena **«Again»** de _YUI_.')).toEqual([
      { text: 'Ya suena ' },
      { text: '«Again»', strong: true },
      { text: ' de ' },
      { text: 'YUI', em: true },
      { text: '.' },
    ])
    render(<SpokenText text="Ya suena **Again de YUI** ahora" animate={false} />)
    const line = screen.getByTestId('spoken-text')
    expect(line.textContent).toBe('Ya suena Again de YUI ahora')
    expect([...line.querySelectorAll('strong')].map((word) => word.textContent)).toEqual(['Again', 'de', 'YUI'])
    expect(line.querySelectorAll('.spoken-w')).toHaveLength(6)
  })

  it('keeps her paragraphs apart and lowers the letter of a long one', () => {
    const { rerender } = render(<SpokenText text={'¡Hola! 🎀\n\n¿Cómo te fue?\nBien, espero.'} animate={false} />)
    const line = screen.getByTestId('spoken-text')
    expect(line.querySelectorAll('.spoken-paragraph')).toHaveLength(1)
    expect(line.querySelectorAll('br')).toHaveLength(1)
    expect(line.hasAttribute('data-long')).toBe(false)
    rerender(<SpokenText text={'palabra '.repeat(45)} animate={false} />)
    expect(screen.getByTestId('spoken-text').hasAttribute('data-long')).toBe(true)
  })

  it('animates only the words that arrive, never the ones already said', () => {
    const { rerender } = render(<SpokenText text="Tres cosas" animate />)
    expect([...document.querySelectorAll('.spoken-w.is-new')].map((word) => (word as HTMLElement).style.animationDelay)).toEqual(['0ms', '45ms'])
    rerender(<SpokenText text="Tres cosas pendientes hoy" animate />)
    const delays = [...document.querySelectorAll('.spoken-w.is-new')].map((word) => (word as HTMLElement).style.animationDelay)
    // The first two keep their delay (no replay); the new ones start their own batch.
    expect(delays).toEqual(['0ms', '45ms', '0ms', '45ms'])
    cleanup()
    render(<SpokenText text="Ya estaba dicho" animate={false} />)
    expect(document.querySelectorAll('.spoken-w.is-new')).toHaveLength(0)
    expect(screen.getByTestId('spoken-text').textContent).toBe('Ya estaba dicho')
  })
})

describe('buildBriefing', () => {
  const since = NOW - 2 * HOUR
  it('puts what waits for you first, then the newest, once per chat', () => {
    const items = buildBriefing({
      ...common,
      since,
      pending: { b: pendingOf('b', true), p: pendingOf('p', true), c: pendingOf('c', false) },
      attention: {
        a: attentionOf([
          { id: 'a1', state: 'unread', outcome: 'completed', at: NOW - HOUR },
          { id: 'a2', state: 'unread', outcome: 'completed', at: NOW - 30 * 60_000 },
        ]),
        c: attentionOf([{ id: 'c1', state: 'unread', outcome: 'failed', at: NOW - 90 * 60_000 }]),
        // Read already, older than «since», or Presencia's own: not told.
        d: attentionOf([{ id: 'd1', state: 'seen', outcome: 'completed', at: NOW - HOUR }]),
        e: attentionOf([{ id: 'e1', state: 'unread', outcome: 'completed', at: since - 1 }]),
        p: attentionOf([{ id: 'p1', state: 'unread', outcome: 'completed', at: NOW - HOUR }]),
      },
      notifications: [
        notice('n1', NOW - 20 * 60_000, { title: 'Hay una versión nueva', tone: 'info', target: { kind: 'update' } }),
        // The same turn the chat already tells, read, old or Presencia's: skipped.
        notice('n2', NOW - HOUR, { target: { kind: 'session', sessionId: 'a', turnId: 'a2' } }),
        notice('n3', NOW - HOUR, { read: true }),
        notice('n4', since - 5),
        notice('n5', NOW - HOUR, { target: { kind: 'session', sessionId: 'p' } }),
      ],
    })
    expect(items.map((item) => item.id)).toEqual(['waiting:b', 'notice:n1', 'turn:a:a2', 'turn:c:c1'])
    expect(items[2]).toMatchObject({ kind: 'done', title: 'Orbe · fase 3', turnId: 'a2' })
    expect(items[3]).toMatchObject({ kind: 'failed', title: 'Hangar' })
  })

  it('leaves out what belongs to another profile', () => {
    const items = buildBriefing({
      ...common,
      profileId: 'work',
      since,
      pending: { b: { ...pendingOf('b', true), profileId: 'home' } },
      attention: {},
      notifications: [notice('n1', NOW - HOUR, { profileId: 'home' }), notice('n2', NOW - HOUR, { profileId: 'work' })],
    })
    expect(items.map((item) => item.id)).toEqual(['notice:n2'])
  })
})

describe('buildDay', () => {
  it('tells today in order: what you said, what she answered, chats and notices', () => {
    const today = buildDay({
      ...common,
      now: NOW,
      presenceTurns: [
        turnOf('t0', 'de ayer', 'Hecho.', NOW - 20 * HOUR),
        turnOf('t1', 'Revisa la CI del orbe cuando termine', 'Hecho, la vigilo.\nTe aviso por Telegram.', NOW - 6 * HOUR),
        turnOf('t2', 'y el instalador?', null, NOW - HOUR + 30 * 60_000),
      ],
      attention: {
        a: attentionOf([
          { id: 'a1', state: 'seen', outcome: 'completed', at: NOW - 4 * HOUR },
          { id: 'a0', state: 'baseline', outcome: 'completed', at: NOW - 5 * HOUR },
          { id: 'a9', state: 'seen', outcome: 'cancelled', at: NOW - 3 * HOUR },
        ]),
        c: attentionOf([{ id: 'c1', state: 'unread', outcome: 'failed', at: NOW - 2 * HOUR }]),
      },
      notifications: [
        notice('n1', NOW - 3 * HOUR, { title: 'Encargo listo' }),
        notice('n2', NOW - 4 * HOUR, { target: { kind: 'session', sessionId: 'a', turnId: 'a1' } }),
        notice('n3', NOW - 25 * HOUR),
      ],
    })
    expect(today.map((entry) => [entry.kind, entry.text])).toEqual([
      ['you', 'Revisa la CI del orbe cuando termine'],
      ['her', 'Hecho, la vigilo.'],
      ['done', 'Orbe · fase 3'],
      ['notice', 'Encargo listo'],
      ['failed', 'Hangar'],
      // A turn still running: what you asked shows, her answer is not there yet.
      ['you', 'y el instalador?'],
    ])
  })

  it('keeps the last entries of a busy day', () => {
    const turns = Array.from({ length: 20 }, (_, index) => turnOf(`t${index}`, `mensaje ${index}`, null, NOW - (20 - index) * 60_000))
    const today = buildDay({ ...common, now: NOW, presenceTurns: turns, attention: {}, notifications: [], limit: 5 })
    expect(today.map((entry) => entry.text)).toEqual(['mensaje 15', 'mensaje 16', 'mensaje 17', 'mensaje 18', 'mensaje 19'])
  })
})

describe('PresenceBrief', () => {
  const items: BriefItem[] = [
    { kind: 'waiting', id: 'waiting:b', sessionId: 'b', title: 'Gateway · WhatsApp', at: null },
    { kind: 'done', id: 'turn:a:a2', sessionId: 'a', turnId: 'a2', title: 'Orbe · fase 3', at: NOW - HOUR },
    { kind: 'notice', id: 'notice:1', title: 'Te guardé una nota', tone: 'info', at: NOW - 2 * HOUR },
    { kind: 'notice', id: 'notice:2', title: 'Hay una versión nueva', tone: 'info', at: NOW - 3 * HOUR },
    { kind: 'failed', id: 'turn:c:c1', sessionId: 'c', turnId: 'c1', title: 'Hangar', at: NOW - 4 * HOUR },
  ]

  it('speaks first, opens each thing and folds into a chip', async () => {
    const open = vi.fn()
    wrap(<PresenceBrief items={items} since={NOW - 5 * HOUR} onOpen={open} />)
    const card = screen.getByTestId('presence-brief')
    expect(card.textContent).toContain('Mientras no estabas')
    expect(card.textContent).toContain('5 cosas')
    expect(screen.getByText('«Gateway · WhatsApp» te espera')).toBeTruthy()
    expect(screen.getByText('Terminó «Orbe · fase 3»')).toBeTruthy()
    // Four at first; the rest on demand.
    expect(screen.queryByText('«Hangar» tuvo un problema')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'y 1 más' }))
    expect(screen.getByText('«Hangar» tuvo un problema')).toBeTruthy()
    await userEvent.click(screen.getByText('Terminó «Orbe · fase 3»'))
    expect(open).toHaveBeenCalledWith(items[1])
    await userEvent.click(screen.getByTestId('presence-brief-ok'))
    const chip = await screen.findByTestId('presence-brief-chip')
    expect(chip.textContent).toBe('5 cosas mientras no estabas')
    await userEvent.click(chip)
    expect(await screen.findByTestId('presence-brief')).toBeTruthy()
  })

  it('says nothing when nothing happened', () => {
    wrap(<PresenceBrief items={[]} since={NOW - HOUR} onOpen={() => undefined} />)
    expect(screen.queryByTestId('presence-brief')).toBeNull()
    expect(screen.queryByTestId('presence-brief-chip')).toBeNull()
  })
})

describe('PresencePanel («Su día»)', () => {
  const task = (id: string, name: string, next: number | null, enabled = true) => ({ id, name, enabled, next_run_at: next }) as unknown as ScheduledTask

  it('shows what waits, what works, today and what it watches', async () => {
    vi.spyOn(engineApi, 'scheduleList').mockResolvedValue({
      now: NOW / 1000,
      tasks: [task('s2', 'Revisar el servidor', NOW / 1000 + 86_400 + 3_600), task('s1', 'Resumen de la mañana', NOW / 1000 + 3_600), task('s3', 'Apagada', NOW / 1000 + 60, false)],
    })
    const open = vi.fn()
    const openTarget = vi.fn()
    wrap(
      <PresencePanel
        waiting={[{ id: 'b', title: 'Gateway · WhatsApp', project: null }]}
        working={[{ id: 'a', title: 'Orbe · fase 3', project: 'key-agent', since: Date.now() - 6 * 60_000 }]}
        today={[
          { kind: 'you', id: 'you:1', at: NOW - 6 * HOUR, text: 'Revisa la CI' },
          { kind: 'done', id: 'turn:a:a1', at: NOW - 4 * HOUR, text: 'Orbe · fase 3', sessionId: 'a', turnId: 'a1' },
          { kind: 'notice', id: 'notice:1', at: NOW - 3 * HOUR, text: 'Encargo listo', tone: 'success', target: { kind: 'schedules' } },
        ]}
        schedules
        onOpen={open}
        onOpenTarget={openTarget}
        onOpenSchedules={() => undefined}
      />,
    )
    expect(screen.getByText('Su día')).toBeTruthy()
    expect(screen.getByTestId('presence-waiting').textContent).toContain('Gateway · WhatsApp')
    expect(screen.getByTestId('presence-working').textContent).toContain('key-agent · hace 6 min')
    const today = screen.getByTestId('presence-today')
    expect(today.textContent).toContain('Tú: «Revisa la CI»')
    expect(today.textContent).toContain('1 chat te espera')
    await userEvent.click(screen.getByText('Terminó «Orbe · fase 3»'))
    expect(open).toHaveBeenCalledWith('a', 'a1')
    await userEvent.click(screen.getByText('Encargo listo'))
    expect(openTarget).toHaveBeenCalledWith({ kind: 'schedules' })
    const watching = await screen.findByText('Resumen de la mañana')
    const names = [...screen.getByTestId('presence-watching').querySelectorAll('b')].map((node) => node.textContent)
    expect(names).toEqual(['Resumen de la mañana', 'Revisar el servidor'])
    expect(watching).toBeTruthy()
  })

  it('names when the next run is', () => {
    const seconds = (at: Date) => at.getTime() / 1000
    expect(nextLabel(seconds(new Date(2026, 11, 15, 18, 0)), NOW, 'es', t)).toMatch(/^hoy a las 18:00$/)
    expect(nextLabel(seconds(new Date(2026, 11, 16, 9, 30)), NOW, 'es', t)).toMatch(/^mañana a las 09:30$/)
    expect(nextLabel(seconds(new Date(2026, 11, 19, 8, 0)), NOW, 'es', t)).toMatch(/ a las 08:00$/)
  })
})

describe('usePresenceAway', () => {
  it('tells nothing the first time, and since when you were away after a while', () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    const first = renderHook(({ active }) => usePresenceAway(active), { initialProps: { active: true } })
    expect(first.result.current).toBeNull()
    expect(readSeenAt()).toBe(NOW)
    // Going to another chat writes when you left.
    vi.setSystemTime(NOW + 10_000)
    first.rerender({ active: false })
    expect(readSeenAt()).toBe(NOW + 10_000)
    // Back after less than the threshold: not «away».
    vi.setSystemTime(NOW + 10_000 + AWAY_MS - 1)
    first.rerender({ active: true })
    expect(first.result.current).toBeNull()
    first.unmount()
    // Back after a while: since when.
    writeSeenAt(NOW)
    vi.setSystemTime(NOW + AWAY_MS + 5_000)
    const back = renderHook(() => usePresenceAway(true))
    expect(back.result.current).toBe(NOW)
    // While you stay, the mark keeps moving.
    act(() => { vi.advanceTimersByTime(30_000) })
    expect(readSeenAt()).toBe(NOW + AWAY_MS + 35_000)
  })
})
