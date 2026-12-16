import type { HandsView } from '../../../electron/shared/hands'
import type { Language } from '../../types'
import { formatTool } from '../activity/formatActivity'
import type { ToolTimelineItem, TurnTimeline } from '../activity/types'

/**
 * Las manos en las apps del dueño (nivel 3, idea-orbe.md §4.3): mirar una
 * ventana y actuar en ella. El portapapeles no cuenta: no se ve ni mueve nada.
 */
export const HANDS_TOOLS: ReadonlySet<string> = new Set([
  'desktop.snapshot',
  'desktop.click',
  'desktop.type',
  'desktop.key',
  'desktop.scroll',
  'desktop.drag',
])

/** Tras la última acción, el marco sigue este rato mientras el turno siga en curso. */
export const HANDS_LINGER_MS = 30_000

/** Cómo se detuvo una acción: el dueño tocó el mouse o el teclado (CU-2). */
export function pausedByOwner(item: ToolTimelineItem): boolean {
  const data = item.presentation?.data as { reason?: unknown } | undefined
  return item.status === 'failed' && data?.reason === 'paused'
}

export interface HandsSessions {
  view: HandsView
  /** Los chats que «Detener» detiene. */
  sessions: string[]
}

export interface HandsInput {
  timelines: Record<string, TurnTimeline>
  busySessions: ReadonlySet<string>
  lang: Language
  calm: boolean
  now: number
}

/**
 * Qué chats usan las manos ahora: un turno en curso cuya última acción en
 * las apps está corriendo o pasó hace menos de `HANDS_LINGER_MS`. Nunca dice
 * más de lo que el Engine informó.
 */
export function buildHandsView(input: HandsInput): HandsSessions {
  let latest: ToolTimelineItem | null = null
  const sessions: string[] = []
  for (const timeline of Object.values(input.timelines)) {
    // Esperando una aprobación no mueve nada: el marco se va hasta que siga.
    if (!input.busySessions.has(timeline.sessionId) || (timeline.status !== 'running' && timeline.status !== 'cancelling')) continue
    let last: ToolTimelineItem | null = null
    for (const item of timeline.items) {
      if (item.type === 'tool' && HANDS_TOOLS.has(item.tool)) last = item
    }
    if (!last) continue
    const running = last.status === 'requested' || last.status === 'running'
    if (!running && input.now - last.occurredAt > HANDS_LINGER_MS) continue
    if (!sessions.includes(timeline.sessionId)) sessions.push(timeline.sessionId)
    if (!latest || last.occurredAt >= latest.occurredAt) latest = last
  }
  const active = sessions.length > 0
  return {
    sessions,
    view: {
      active,
      label: active && latest ? clip(formatTool(latest, input.lang), 120) : null,
      chats: sessions.length,
      paused: active && latest ? pausedByOwner(latest) : false,
      lang: input.lang,
      calm: input.calm,
    },
  }
}

function clip(text: string, max: number): string {
  const flat = text.trim()
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}
